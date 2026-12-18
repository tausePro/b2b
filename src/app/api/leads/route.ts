import { createClient } from '@supabase/supabase-js';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApiRoles } from '@/lib/auth/apiRouteGuards';
import { userHasAnyRole } from '@/lib/auth/roles';
import { LEAD_ID_PATTERN, parseAdminLeadQuery } from '@/lib/leads-query';
import { safeEnqueueLeadNotifications } from '@/lib/notifications/leads';
import {
  LEAD_TRACKING_MIGRATION_MESSAGE, getImprimaWebAdvisor, leadTrackingEnabled, loadAdvisorNames, loadLatestNotes, loadLeadAdvisors, loadLeadEvents, recordLeadEvents,
  type LeadLatestNote,
} from '@/lib/leads/seguimiento.server';
import { isImprimaWebLead, LEAD_ESTADOS } from '@/lib/leads/seguimiento';
import { LEAD_GOALS_MIGRATION_MESSAGE, LeadGoalError, isNewClient, validateCitaDate } from '@/lib/leads/metas';
import { clientStatusEvent, leadGoalsEnabled, resolveOdooClientForLead } from '@/lib/leads/metas.server';
import { safeSendPushToUsers } from '@/lib/push/push.server';
import { buildPushPayload } from '@/lib/push/shared';
import {
  LEAD_DUPLICATE_WINDOW_MS, LeadValidationError, isLeadHoneypotFilled, normalizeLeadSource, validateLeadContact,
} from '@/lib/leads/validation';
import {
  EMPAQUES_PERSONALIZADOS_FILE_TYPES,
  type EmpaquesPersonalizadosArchivo,
  type EmpaquesPersonalizadosDetalle,
} from '@/lib/empaques/personalizados-shared';

const LEAD_MANAGER_ROLES = ['super_admin', 'direccion', 'editor_contenido'] as const;
const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);
const EMPAQUES_SOLICITUDES_BUCKET = 'empaques-solicitudes';

function normalizePrivatePath(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw || raw !== raw.trim()
    || /[\\:%?#]/.test(raw)
    || Array.from(raw).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
    || raw.split('/').some((part) => !part || part === '.' || part === '..')) return null;
  return raw;
}

function normalizePrivateSignedUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    const storageUrl = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!);
    if (!['https:', 'http:'].includes(url.protocol) || url.origin !== storageUrl.origin
      || url.username || url.password
      || !url.pathname.startsWith(`/storage/v1/object/sign/${EMPAQUES_SOLICITUDES_BUCKET}/`)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function normalizePrivateFiles(raw: unknown): EmpaquesPersonalizadosArchivo[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap<EmpaquesPersonalizadosArchivo>((value) => {
    if (!value || typeof value !== 'object') return [];
    const file = value as Partial<EmpaquesPersonalizadosArchivo>;
    const path = normalizePrivatePath(file.path);
    if (!path || typeof file.nombre !== 'string' || typeof file.tipo !== 'string'
      || !(file.tipo === 'image/tiff' || (EMPAQUES_PERSONALIZADOS_FILE_TYPES as readonly string[]).includes(file.tipo))
      || typeof file.tamano !== 'number' || !Number.isFinite(file.tamano) || file.tamano < 0) return [];
    const previewPath = normalizePrivatePath(file.preview_path);
    const validation = file.validacion;
    const validacion = validation && [
      validation.ancho_px, validation.alto_px, validation.ppp_efectivos,
      validation.ancho_impresion_cm, validation.alto_impresion_cm,
    ].every((number) => typeof number === 'number' && Number.isFinite(number) && number > 0)
      && typeof validation.proporcion_diferente === 'boolean'
      && typeof validation.resolucion_recomendada === 'boolean'
      ? {
        ancho_px: validation.ancho_px,
        alto_px: validation.alto_px,
        ppp_efectivos: validation.ppp_efectivos,
        ancho_impresion_cm: validation.ancho_impresion_cm,
        alto_impresion_cm: validation.alto_impresion_cm,
        proporcion_diferente: validation.proporcion_diferente,
        resolucion_recomendada: validation.resolucion_recomendada,
      } : undefined;
    return [{
      path,
      nombre: file.nombre,
      tipo: file.tipo,
      tamano: file.tamano,
      signed_url: null,
      cara: file.cara === 'frente' || file.cara === 'reverso' ? file.cara : undefined,
      preview_path: previewPath && /\.png$/i.test(previewPath) ? previewPath : null,
      preview_url: null,
      sha256: typeof file.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(file.sha256) ? file.sha256 : undefined,
      validacion,
    }];
  });
}

async function signPrivatePaths(paths: string[], download = false): Promise<Map<string, string>> {
  const signedUrlByPath = new Map<string, string>();
  if (paths.length === 0) return signedUrlByPath;
  const { data, error } = await supabaseAdmin.storage
    .from(EMPAQUES_SOLICITUDES_BUCKET)
    .createSignedUrls(Array.from(new Set(paths)), 60 * 60, { download });
  if (error) throw error;
  for (const signed of data ?? []) {
    const url = normalizePrivateSignedUrl(signed.signedUrl);
    if (signed.path && url) signedUrlByPath.set(signed.path, url);
  }
  return signedUrlByPath;
}

// Campos de atribución aceptados por el POST. Todos opcionales;
// provienen de la cookie `lead_attr` escrita por
// `captureLeadAttributionFromUrl()` cuando el visitante llega con
// gclid/utm_* en la URL. Se sanitizan antes de persistir.
const ATTRIBUTION_KEYS = [
  'gclid',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'referrer',
  'landing_url',
] as const;
const MAX_ATTR_LEN = 500;

function sanitizeAttributionString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_ATTR_LEN);
}

function sanitizeClickAt(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  // Evitamos aceptar timestamps futuros (más de 5 minutos por encima
  // del reloj del servidor) para protegernos de cookies manipuladas.
  if (parsed.getTime() > Date.now() + 5 * 60 * 1000) return null;
  return parsed.toISOString();
}

async function notifyAssignment(userId: string, id: string, lead: { nombre: string; empresa: string | null; telefono: string | null }) {
  await safeSendPushToUsers([{
    usuarioId: userId,
    payload: buildPushPayload({
      title: 'Te asignaron un lead',
      body: [lead.nombre, lead.empresa, lead.telefono].filter(Boolean).join(' · '),
      url: `/dashboard/leads?lead=${id}`, tag: `lead-asignado-${id}`,
    }),
  }]);
}

// POST — público: crear lead
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
    }
    if (isLeadHoneypotFilled(body)) {
      return NextResponse.json({ error: 'No se pudo registrar la solicitud.' }, { status: 400 });
    }
    let contact;
    try {
      contact = validateLeadContact(body);
    } catch (validationError) {
      if (validationError instanceof LeadValidationError) {
        return NextResponse.json({ error: validationError.message, field: validationError.field }, { status: 400 });
      }
      throw validationError;
    }
    const { nombre, empresa, email, telefono, mensaje } = contact;
    const fuente = normalizeLeadSource(body.fuente);
    // numero_whatsapp_override permite redirigir la conversacion a un
    // numero distinto al global (ej: WhatsApp de la comercial especifica
    // cuando el lead viene de una tarjeta del equipo). Se sanitiza a
    // solo digitos; si queda vacio, se ignora.
    const overrideRaw =
      typeof body.numero_whatsapp_override === 'string'
        ? body.numero_whatsapp_override
        : '';
    const numeroOverride = overrideRaw.replace(/\D/g, '');

    // Extrae y sanitiza la atribución desde el payload (cookie lead_attr
    // reenviada por el cliente). Cualquier valor vacío o mal formado se
    // convierte en null para no poluir la tabla.
    const attribution: Record<string, string | null> = {};
    const attrSource =
      body.attribution && typeof body.attribution === 'object'
        ? (body.attribution as Record<string, unknown>)
        : {};
    for (const key of ATTRIBUTION_KEYS) {
      attribution[key] = sanitizeAttributionString(attrSource[key]);
    }
    const clickAt = sanitizeClickAt(attrSource.click_at);

    // Reenvíos (doble clic, reintentos de red) del mismo contacto y canal en
    // pocos minutos reutilizan el lead ya creado: no duplican registros,
    // avisos por correo ni conversiones.
    let duplicateQuery = supabaseAdmin
      .from('leads')
      .select('id')
      .eq('fuente', fuente)
      .ilike('nombre', nombre)
      .gte('created_at', new Date(Date.now() - LEAD_DUPLICATE_WINDOW_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(1);
    duplicateQuery = email ? duplicateQuery.eq('email', email) : duplicateQuery.is('email', null);
    duplicateQuery = telefono ? duplicateQuery.eq('telefono', telefono) : duplicateQuery.is('telefono', null);
    const { data: duplicates, error: duplicateError } = await duplicateQuery;
    if (duplicateError) throw duplicateError;

    let data = duplicates?.[0] ?? null;
    if (!data) {
      const advisor = isImprimaWebLead(fuente, request.headers.get('host') || request.nextUrl.hostname) && !numeroOverride
        ? await getImprimaWebAdvisor() : null;
      const inserted = await supabaseAdmin
        .from('leads')
        .insert({
          nombre,
          empresa,
          email,
          telefono,
          mensaje,
          fuente,
          estado: 'nuevo',
          whatsapp_enviado: true,
          ...(advisor && { asignado_a: advisor.id }),
          ...attribution,
          click_at: clickAt,
        })
        .select('id')
        .single();
      if (inserted.error) throw inserted.error;
      data = inserted.data;

      if (advisor) {
        await recordLeadEvents([{
          lead_id: data.id, tipo: 'asignacion', usuario_id: null, detalle: `Asignación automática del sitio Imprima a ${advisor.nombre}`,
        }]).catch(() => console.warn('[leads] No se pudo registrar el evento de asignación automática.'));
        await notifyAssignment(advisor.id, data.id, contact);
      }

      // Aviso interno por correo (outbox con reintentos). Nunca bloquea el lead.
      await safeEnqueueLeadNotifications(String(data.id));
    }

    // Obtener config WhatsApp
    const { data: config } = await supabaseAdmin
      .from('landing_contenido')
      .select('contenido')
      .eq('id', 'config_whatsapp')
      .single();

    const whatsapp = config?.contenido || {};
    const numeroGlobal = (whatsapp.numero as string) || '';
    const msgDefault = (whatsapp.mensaje_default as string) || '';

    // Prioridad: numeroOverride > numero global configurado en config_whatsapp.
    // Si ambos estan vacios no se arma wa.me y el front simplemente cierra
    // el modal tras guardar el lead (queda registrado igualmente en BD).
    const numeroFinal = numeroOverride || numeroGlobal.replace(/\D/g, '');

    let whatsappUrl = '';
    if (numeroFinal) {
      const textoMsg = mensaje?.trim()
        ? `Hola, soy ${nombre}${empresa ? ` de ${empresa}` : ''}. ${mensaje}`
        : `${msgDefault} Soy ${nombre}${empresa ? ` de ${empresa}` : ''}.`;
      whatsappUrl = `https://wa.me/${numeroFinal}?text=${encodeURIComponent(textoMsg)}`;
    }

    return NextResponse.json({ lead: data, whatsapp_url: whatsappUrl });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error al crear lead';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// GET — admin: listar leads
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeApiRoles(['super_admin', 'direccion', 'editor_contenido', 'asesor']);
    if (auth instanceof NextResponse) return auth;
    // Dirección, Super Admin y Editor ven todos los leads; la asesora solo los asignados a ella (requiere la migración 056).
    const fullAccess = userHasAnyRole(auth.actor, LEAD_MANAGER_ROLES);
    const tracking = await leadTrackingEnabled().catch(() => false);
    if (!fullAccess && !tracking) return NextResponse.json({ error: LEAD_TRACKING_MIGRATION_MESSAGE }, { status: 409 });

    const { searchParams } = request.nextUrl;
    let options;
    try { options = parseAdminLeadQuery(searchParams); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Consulta inválida.' }, { status: 400 }); }
    const { leadId, limit, offset, since } = options;
    const estado = searchParams.get('estado');
    const fuente = searchParams.get('fuente');
    // fuente_prefix: filtra por prefijo (ej: 'producto_' matchea
    // producto_12, producto_34_cta, etc.). Util para agrupar fuentes
    // dinamicas en el dashboard sin tener un listado exhaustivo.
    const fuentePrefix = searchParams.get('fuente_prefix');

    let query = supabaseAdmin
      .from('leads')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (leadId) query = query.eq('id', leadId);
    if (!fullAccess) query = query.eq('asignado_a', auth.actor.id);
    if (since) query = query.gte('created_at', since);
    if (!leadId && estado && estado !== 'todos') query = query.eq('estado', estado);
    if (!leadId && fuente && fuente !== 'todos') {
      query = query.eq('fuente', fuente);
    } else if (!leadId && fuentePrefix) {
      // Escapamos wildcards del usuario (%, _) antes de hacer LIKE para
      // evitar que un prefix 'foo_' matchee demasiado ancho (siempre lo
      // haria porque _ en LIKE es comodin de un char). Uso like() directo
      // con anchura fija y acepto ese comportamiento porque los prefijos
      // del admin son controlados por nosotros.
      query = query.like('fuente', `${fuentePrefix}%`);
    }

    const { data, error, count } = await query;
    if (error) throw error;

    const leads = data ?? [];
    if (leadId && leads.length === 0) return NextResponse.json({ error: 'El lead ya no está disponible.' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
    const warnings: string[] = [];
    const personalizedLeadIds = leads
      .filter((lead) => lead.fuente === 'empaques_personalizados')
      .map((lead) => lead.id);
    const detailByLeadId = new Map<string, EmpaquesPersonalizadosDetalle>();

    if (personalizedLeadIds.length > 0) {
      const { data: detailRows, error: detailError } = await supabaseAdmin
        .from('lead_empaques_personalizados')
        .select('id, lead_id, tipo_empaque, uso_producto, medida_largo, medida_ancho, medida_alto, unidad_medida, material, impresion, cantidad, ciudad_entrega, fecha_requerida, comentarios, archivos, created_at, referencia_sku, impresion_sku, modalidad, caras, area_alto_cm, area_ancho_cm')
        .in('lead_id', personalizedLeadIds);
      if (detailError) throw detailError;

      const rows = ((detailRows ?? []) as unknown as EmpaquesPersonalizadosDetalle[]).map((row) => ({
        ...row,
        archivos: normalizePrivateFiles(row.archivos),
      }));
      const signedPaths = await Promise.allSettled([
        signPrivatePaths(rows.flatMap((row) => row.archivos.map((file) => file.path)), true),
        signPrivatePaths(rows.flatMap((row) => row.archivos.flatMap((file) => file.preview_path ? [file.preview_path] : []))),
      ]);
      const [signedUrlByPath, previewUrlByPath] = signedPaths.map((result) => result.status === 'fulfilled' ? result.value : new Map<string, string>());
      if (signedPaths.some((result) => result.status === 'rejected')) warnings.push('No se pudieron renovar todos los enlaces privados. La información del lead está disponible; vuelve a actualizar para consultar sus archivos.');

      for (const row of rows) {
        const archivos = row.archivos.map((file) => ({
          ...file,
          signed_url: signedUrlByPath.get(file.path) ?? null,
          preview_url: file.preview_path ? previewUrlByPath.get(file.preview_path) ?? null : null,
        }));
        detailByLeadId.set(row.lead_id, {
          ...row,
          referencia_sku: row.referencia_sku ?? null,
          impresion_sku: row.impresion_sku ?? null,
          modalidad: row.modalidad ?? null,
          caras: row.caras ?? null,
          area_alto_cm: row.area_alto_cm ?? null,
          area_ancho_cm: row.area_ancho_cm ?? null,
          archivos,
        });
      }
    }

    // Seguimiento (migración 056): asesora asignada, historial y lista de asesoras para asignar.
    const assignedIds = leads.map((lead) => lead.asignado_a).filter((value): value is string => typeof value === 'string');
    const advisorNames = tracking ? await loadAdvisorNames(assignedIds).catch(() => new Map<string, string>()) : new Map<string, string>();
    const latestNotes = tracking && !leadId ? await loadLatestNotes(leads.map((lead) => lead.id)).catch(() => new Map<string, LeadLatestNote>()) : new Map<string, LeadLatestNote>();
    const results = leads.map((lead) => ({
      ultima_nota: latestNotes.get(lead.id) ?? (lead.notas ? { detalle: lead.notas, created_at: null, autor: null } : null),
      ...lead,
      empaques_personalizado: detailByLeadId.get(lead.id) ?? null,
      asignado_nombre: typeof lead.asignado_a === 'string' ? advisorNames.get(lead.asignado_a) ?? null : null,
    }));
    const features = { seguimiento: tracking, alcance: fullAccess ? 'todos' : 'propios', metas: tracking && await leadGoalsEnabled().catch(() => false) };
    const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
    if (leadId) {
      const eventos = await loadLeadEvents(results[0], tracking).catch(() => {
        warnings.push('No se pudo cargar el historial de actividad.');
        return [];
      });
      return NextResponse.json({ lead: results[0], eventos, features, warnings }, { headers });
    }
    const asesoras = tracking && fullAccess ? await loadLeadAdvisors().catch(() => []) : [];
    return NextResponse.json({ leads: results, total: count, warnings, features, asesoras }, { headers });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error al listar leads';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// PUT — admin: actualizar estado de lead
export async function PUT(request: NextRequest) {
  try {
    const auth = await authorizeApiRoles(['super_admin', 'direccion', 'editor_contenido', 'asesor']);
    if (auth instanceof NextResponse) return auth;
    const fullAccess = userHasAnyRole(auth.actor, LEAD_MANAGER_ROLES);

    const body = await request.json();
    const { id, estado, notas, asignado_a: assignedTo, nota, cita_at: citaInput, odoo_partner_id: partnerInput } = body;
    if (!fullAccess && assignedTo !== undefined) return NextResponse.json({ error: 'La asignación de leads la hace Dirección.' }, { status: 403 });
    let citaAt: string | null | undefined;
    try { citaAt = citaInput === undefined ? undefined : validateCitaDate(citaInput); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Fecha de cita inválida.' }, { status: 400 }); }
    if (partnerInput !== undefined && partnerInput !== null && (!Number.isSafeInteger(partnerInput) || partnerInput <= 0)) return NextResponse.json({ error: 'Cliente de Odoo inválido.' }, { status: 400 });
    const partnerId = partnerInput as number | null | undefined;
    if ((citaAt !== undefined || partnerId !== undefined) && !await leadGoalsEnabled().catch(() => false)) return NextResponse.json({ error: LEAD_GOALS_MIGRATION_MESSAGE }, { status: 409 });

    if (typeof id !== 'string' || id.length !== 36 || !LEAD_ID_PATTERN.test(id)) return NextResponse.json({ error: 'ID de lead inválido' }, { status: 400 });
    if (estado !== undefined && !['nuevo', 'contactado', 'convertido', 'descartado'].includes(estado)) return NextResponse.json({ error: 'Estado de lead inválido' }, { status: 400 });
    if (notas !== undefined && notas !== null && typeof notas !== 'string') return NextResponse.json({ error: 'Las notas deben ser texto.' }, { status: 400 });
    if (assignedTo !== undefined && assignedTo !== null && (typeof assignedTo !== 'string' || !LEAD_ID_PATTERN.test(assignedTo))) return NextResponse.json({ error: 'Asesora inválida.' }, { status: 400 });
    if (nota !== undefined && (typeof nota !== 'string' || !nota.trim() || nota.length > 2000)) return NextResponse.json({ error: 'La nota debe tener entre 1 y 2.000 caracteres.' }, { status: 400 });

    const tracking = await leadTrackingEnabled().catch(() => false);
    if ((assignedTo !== undefined || nota !== undefined) && !tracking) return NextResponse.json({ error: LEAD_TRACKING_MIGRATION_MESSAGE }, { status: 409 });

    const { data: current, error: currentError } = await supabaseAdmin.from('leads').select('*').eq('id', id).maybeSingle();
    if (currentError) throw currentError;
    if (!current || (!fullAccess && current.asignado_a !== auth.actor.id)) return NextResponse.json({ error: 'El lead ya no está disponible.' }, { status: 404 });

    const updateData: Record<string, unknown> = {};
    const events: { lead_id: string; tipo: 'nota' | 'estado' | 'asignacion'; detalle: string; usuario_id: string }[] = [];
    const label = (value: string) => LEAD_ESTADOS.find((option) => option.value === value)?.label ?? value;
    if (estado !== undefined && estado !== current.estado) {
      updateData.estado = estado;
      // Primer contacto: tiempo de respuesta desde la llegada del lead.
      if (tracking && current.estado === 'nuevo' && !current.contactado_at) updateData.contactado_at = new Date().toISOString();
      events.push({ lead_id: id, tipo: 'estado', detalle: `Estado: ${label(current.estado)} → ${label(estado)}`, usuario_id: auth.actor.id });
    }
    if (notas !== undefined) updateData.notas = notas;
    let assignedAdvisor: { id: string; nombre: string } | null = null;
    if (assignedTo !== undefined && assignedTo !== (current.asignado_a ?? null)) {
      if (assignedTo !== null) {
        assignedAdvisor = (await loadLeadAdvisors()).find((advisor) => advisor.id === assignedTo) ?? null;
        if (!assignedAdvisor) return NextResponse.json({ error: 'Solo se puede asignar a una asesora activa.' }, { status: 400 });
      }
      updateData.asignado_a = assignedTo;
      events.push({ lead_id: id, tipo: 'asignacion', detalle: assignedAdvisor ? `Asignado a ${assignedAdvisor.nombre}` : 'Quedó sin asignar', usuario_id: auth.actor.id });
    }
    if (nota !== undefined) events.push({ lead_id: id, tipo: 'nota', detalle: nota.trim(), usuario_id: auth.actor.id });
    // Cambio automático de estado (cita o cliente nuevo) cuando la solicitud no trae un estado explícito.
    const moveTo = (next: 'contactado' | 'convertido') => {
      const previous = (updateData.estado as string | undefined) ?? current.estado;
      if (estado !== undefined || previous === next || (next === 'contactado' && previous !== 'nuevo')) return;
      updateData.estado = next;
      if (tracking && current.estado === 'nuevo' && !current.contactado_at) updateData.contactado_at = new Date().toISOString();
      events.push({ lead_id: id, tipo: 'estado', detalle: `Estado: ${label(previous)} → ${label(next)}`, usuario_id: auth.actor.id });
    };
    if (citaAt !== undefined && citaAt !== (current.cita_at ?? null)) {
      updateData.cita_at = citaAt;
      events.push({ lead_id: id, tipo: 'estado', detalle: citaAt ? `Cita realizada el ${new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${citaAt}T12:00:00Z`))}` : 'Se desmarcó la cita realizada', usuario_id: auth.actor.id });
      if (citaAt) moveTo('contactado');
    }
    if (partnerId !== undefined && partnerId !== (current.odoo_partner_id ?? null)) {
      if (partnerId === null) {
        Object.assign(updateData, { odoo_partner_id: null, odoo_partner_nombre: null, primera_factura: null, primera_factura_at: null, cliente_existente: false, odoo_revisado_at: null });
        events.push({ lead_id: id, tipo: 'estado', detalle: `Se quitó el vínculo con ${current.odoo_partner_nombre ?? 'el cliente de Odoo'}`, usuario_id: auth.actor.id });
      } else {
        let odooUserId: number | null = null;
        if (!fullAccess) {
          const { data: seller } = await supabaseAdmin.from('usuarios').select('odoo_user_id').eq('id', auth.actor.id).maybeSingle();
          odooUserId = Number(seller?.odoo_user_id);
          if (!Number.isSafeInteger(odooUserId) || odooUserId <= 0) return NextResponse.json({ error: 'Tu usuario no tiene vendedor de Odoo vinculado. Pide a Dirección que vincule el cliente.' }, { status: 409 });
        }
        let resolved;
        try { resolved = await resolveOdooClientForLead(partnerId, current.created_at, odooUserId); }
        catch (error) {
          if (error instanceof LeadGoalError) return NextResponse.json({ error: error.message }, { status: error.status });
          console.error('[leads] vínculo Odoo', error);
          return NextResponse.json({ error: 'No se pudo consultar Odoo. Intenta de nuevo en unos segundos.' }, { status: 502 });
        }
        const { data: linked, error: linkedError } = await supabaseAdmin.from('leads').select('id, nombre').eq('odoo_partner_id', resolved.id).neq('id', id).limit(1);
        if (linkedError) throw linkedError;
        if (linked?.[0]) return NextResponse.json({ error: `${resolved.name} ya está vinculado al lead de ${linked[0].nombre}.` }, { status: 409 });
        Object.assign(updateData, { odoo_partner_id: resolved.id, odoo_partner_nombre: resolved.name, ...resolved.status, odoo_revisado_at: new Date().toISOString() });
        events.push({ lead_id: id, tipo: 'estado', detalle: `Vinculado al cliente de Odoo ${resolved.name}`, usuario_id: auth.actor.id });
        const statusEvent = clientStatusEvent(resolved.status);
        if (statusEvent) events.push({ lead_id: id, tipo: 'estado', detalle: statusEvent, usuario_id: auth.actor.id });
        if (isNewClient(resolved.status)) moveTo('convertido');
      }
    }

    let lead = current;
    if (Object.keys(updateData).length > 0) {
      const { data, error } = await supabaseAdmin.from('leads').update(updateData).eq('id', id).select().single();
      if (error) throw error;
      lead = data;
    }
    if (tracking) await recordLeadEvents(events);
    if (assignedAdvisor) await notifyAssignment(assignedAdvisor.id, id, lead);

    return NextResponse.json({ lead: { ...lead, asignado_nombre: assignedAdvisor?.nombre ?? (lead.asignado_a ? undefined : null) } });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error al actualizar lead';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// DELETE — admin: eliminar lead. Hard-delete restringido a super_admin
// y direccion. Caso de uso principal: limpiar leads de prueba creados
// durante QA del sitio. Si en el futuro queremos papelera con opcion
// de restaurar, migrar a soft-delete via columna `deleted_at`.
//
// Acepta un solo id (`?id=<uuid>`) o multiples via body JSON
// (`{ ids: [uuid, uuid] }`) para habilitar borrado masivo.
export async function DELETE(request: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });

    const { data: perfil } = await supabase
      .from('usuarios')
      .select('rol, activo')
      .eq('auth_id', user.id)
      .single();

    // Intencionalmente mas restrictivo que PUT: solo roles administrativos
    // altos pueden eliminar. 'editor_contenido' puede gestionar leads
    // pero no borrarlos.
    if (!perfil?.activo || (perfil.rol !== 'super_admin' && perfil.rol !== 'direccion')) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
    }

    const ids: string[] = [];

    const idFromQuery = request.nextUrl.searchParams.get('id');
    if (idFromQuery) ids.push(idFromQuery);

    // Parsear body solo si vino con contenido (DELETE suele no tenerlo).
    try {
      const raw = await request.text();
      if (raw) {
        const body = JSON.parse(raw) as { ids?: unknown };
        if (Array.isArray(body.ids)) {
          for (const id of body.ids) {
            if (typeof id === 'string' && id.length > 0) ids.push(id);
          }
        }
      }
    } catch {
      // Body no-JSON: lo ignoramos, usamos solo ?id=.
    }

    // Deduplicar y validar formato UUID basico (prevenir injection en el
    // query aunque supabase-js ya parametriza).
    const uuidRegex = /^[0-9a-fA-F-]{36}$/;
    const idsValidos = Array.from(new Set(ids)).filter((id) => uuidRegex.test(id));

    if (idsValidos.length === 0) {
      return NextResponse.json({ error: 'Se requiere al menos un ID valido' }, { status: 400 });
    }

    const { data: personalizedRows, error: personalizedError } = await supabaseAdmin
      .from('lead_empaques_personalizados')
      .select('archivos')
      .in('lead_id', idsValidos);
    if (personalizedError) throw personalizedError;

    const privatePaths = Array.from(new Set((personalizedRows ?? []).flatMap((row) => {
      const archivos = Array.isArray(row.archivos) ? row.archivos as Array<{ path?: unknown; preview_path?: unknown } | null> : [];
      return archivos
        .flatMap((file) => [normalizePrivatePath(file?.path), normalizePrivatePath(file?.preview_path)])
        .filter((path): path is string => path !== null);
    })));
    const { error, count } = await supabaseAdmin
      .from('leads')
      .delete({ count: 'exact' })
      .in('id', idsValidos);

    if (error) throw error;

    let warning: string | null = null;
    if (privatePaths.length > 0) {
      const { error: storageError } = await supabaseAdmin.storage
        .from(EMPAQUES_SOLICITUDES_BUCKET)
        .remove(privatePaths);
      warning = storageError?.message ?? null;
    }

    return NextResponse.json({ eliminados: count ?? 0, warning });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error al eliminar lead';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
