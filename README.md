This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

## Configuración de catálogo por empresa (portal cliente)

Desde **Admin > Empresas > Configuración > Productos Odoo** ahora se puede:

1. Marcar productos individuales como visibles en portal (check **Portal** en cada tarjeta).
2. Activar **Restringir catálogo a selección** para que el cliente vea solo esos productos.
3. Definir visibilidad de precios por rol cliente:
   - **Precios visibles para sucursales** (rol `comprador`)
   - **Precios visibles para aprobador** (rol `aprobador`)

La configuración se guarda en `empresa_configs.configuracion_extra` y la selección de productos en `productos_autorizados`.

Claves usadas en `configuracion_extra`:

- `restringir_catalogo_portal` (boolean)
- `mostrar_precios_comprador` (boolean)
- `mostrar_precios_aprobador` (boolean)

## Blindaje de pedidos (RLS)

La política `pedido_items_insert` valida ahora la regla de catálogo restringido en base de datos:

- Si `restringir_catalogo_portal = false`, permite insertar cualquier `odoo_product_id` del pedido.
- Si `restringir_catalogo_portal = true`, solo permite productos activos en `productos_autorizados` para esa empresa.

Migración: `supabase/migrations/012_blindaje_pedido_items_portal.sql`.

## Idempotencia de pedidos y sincronización Odoo

La migración `supabase/migrations/045_pedidos_idempotencia_odoo.sql` debe aplicarse antes de desplegar el código que la consume. Agrega:

- Llave de idempotencia por usuario para impedir pedidos duplicados por doble envío o reintentos.
- Claim atómico de sincronización para evitar dos `sale.order` concurrentes para el mismo pedido.
- Unicidad de `odoo_sale_order_id` y serialización de la numeración `PED-AAAA-NNNN`.

La antigüedad del costo se lee directamente desde Odoo mediante `last_purchase_date`, `last_purchase_days` y `last_purchase_days_label`. El semáforo replica los rangos de Odoo: 0–30 verde, 31–60 azul, 61–90 amarillo y más de 90 rojo.

ARIS MINING SEGOVIA usa `modo_pricing = 'pricelist'`; sus precios de venta provienen exclusivamente de la lista asignada en Odoo y no del esquema costo+margen.

## Configurador de Empaques Personalizados

La migración `supabase/migrations/046_empaques_personalizados.sql` debe aplicarse antes de desplegar el configurador. Crea el detalle estructurado de las solicitudes y el bucket privado `empaques-solicitudes`.

- Vista pública: `/empaques/personalizados` y `/personalizados` desde el subdominio de Empaques.
- La migración adicional `supabase/migrations/049_empaques_tiff_por_cara.sql` debe aplicarse completa antes de desplegar la selección acotada y la carga TIFF. Conserva las solicitudes antiguas y sus JPG/PNG/WEBP/PDF.
- Solo ofrece las seis referencias kraft configuradas en Supabase. El área imprimible es fija por referencia y no representa las dimensiones físicas de la bolsa.
- Producción utiliza los SKU `2300100105` (una cara) o `2300100190` (dos). Muestra utiliza `2300100191` para ambas opciones, sin duplicar el servicio por cara.
- Requiere un TIFF para frente o dos TIFF separados para frente/reverso. Valida mínimo 150 ppp efectivos, recomienda 300 y ajusta proporcionalmente dentro del área, sin recortar ni estirar.
- Los originales privados se suben directamente a Storage con autorización temporal sin sobrescritura. Se aceptan hasta 100 MiB por original y 64 millones de píxeles, sujetos a límites de memoria/procesamiento; el límite global de Storage también debe permitirlo.
- El servidor verifica TIFF, genera PNG sRGB sin metadatos privados y conserva el SHA-256 del original. La vista previa es orientativa, no una prueba de color sobre kraft.
- Crea un lead con fuente `empaques_personalizados` mediante registro transaccional e idempotente y ofrece continuidad por WhatsApp. No acepta archivos sin validación o reutilizados en otra solicitud.
- No crea productos ni cotizaciones en Odoo y no calcula precios automáticos.
- Referencias y textos se gestionan desde Admin > Empaques > Landing; los cambios parciales conservan el catálogo configurado.
- Admin > Leads muestra referencia, servicio, áreas y vistas previas por cara; originales y previews se consultan mediante URLs firmadas temporales.
- Reservas: 12 cargas por origen en 30 minutos y 500 globales en 24 horas. Autorizaciones de dos horas; las cargas abandonadas caducadas hace más de 25 horas se limpian oportunistamente al iniciar otras, sin borrar archivos de leads.
- `npm run test:empaques` verifica el decodificador y contratos sin subir archivos. `npm run test:empaques:integration` es de solo lectura y requiere la 049 aplicada. El flujo completo debe validarse después con un arte real y un envío autorizado.

## Usuarios cliente multiempresa

La migración `supabase/migrations/047_usuarios_multiempresa.sql` debe aplicarse antes del código. Mantiene la empresa principal existente y agrega asociaciones con rol y sedes por empresa.

- Un mismo correo puede operar como comprador o aprobador en distintas empresas.
- Cada asociación define varias sedes autorizadas y una sede predeterminada opcional.
- El header permite cambiar la empresa activa y actualiza rol, branding, catálogo y visibilidad de precios.
- El carrito se almacena por usuario y empresa para impedir cruces de productos o tarifas.
- Pedidos, aprobaciones, presupuestos y notificaciones validan empresa, rol y sede en backend y RLS.
- Al asociar un correo existente no se crea una segunda cuenta de autenticación.
- Retirar una empresa no desactiva al usuario mientras conserve otras asociaciones activas.

Validación:

```bash
npm test
npm run test:multiempresa:integration
npm run build
```

## Comisión habitual por categoría

Desde v2.14.24, **Comisiones y bono plataforma** y el resumen financiero de Gerencia muestran la comisión habitual desglosada por asesora y categoría:

- **Soluciones de Empaques**: 2% para la categoría Odoo 132 y todos sus descendientes.
- **Tóner genéricos**: 2% para la categoría Odoo 26 y todos sus descendientes.
- **General**: 1% para las demás categorías identificadas. Las líneas sin categoría confirmada se muestran pendientes.
- **Margen menor al 15%** (desde v2.14.30, para todas las fechas): las líneas de categoría general con margen bruto por línea (utilidad ÷ venta sin IVA, redondeado a dos decimales) menor al 15% comisionan 0,5%. Tóner genéricos y Empaques conservan el 2% sin importar el margen. Si la línea no tiene costo verificado, su comisión queda pendiente. En octubre de 2026 la regla bajó la comisión del equipo de 6.609.628 a 6.493.058 (79 líneas).
- **Margen menor al 10%** (desde v2.14.62, para todas las fechas, definido por Gerencia el 2026-12-09): cualquier línea con margen bruto menor al 10% comisiona 0%, incluidos tóner genéricos y Empaques. Entre 10% y 15% las líneas generales siguen en 0,5%, y tóner y Empaques en 2%. Sin costo verificado, la comisión de cualquier categoría queda pendiente, porque no se puede confirmar si el margen es menor al 10%. Bono Plataforma muestra la fila "Margen menor al 10%" y el detalle de esos productos (factura, cliente, producto, cantidad y base, sin costo ni margen). Impacto en la comisión conocida del equipo: septiembre −22.419, octubre −19.364, noviembre −30.110 y diciembre (1 al 9) −32.010.
- **Comisión de Carlos Andrés Muñoz Villa, Compras** (usuario «Andrés Muñoz» en el portal; v2.14.64; tasa corregida por Gerencia el 2026-12-30, antes 0,01%): 0,1% de toda la venta neta sin IVA de la compañía en el mes (todas las asesoras y facturas sin vendedor), con notas crédito restando y **sin Empaques**, que es una unidad de negocio aparte y no comisiona. Mismas condiciones de margen que las asesoras: menor al 10% no paga, entre 10% y 15% paga la mitad (0,05%), desde 15% completa; sin costo o categoría verificados queda pendiente. Se ve al inicio de Comisiones, en la consulta de equipo de Dirección y Super Admin (`administrator` en `GET /api/comisiones/habitual`). Dirección y Super Admin eligen en el mismo bloque desde qué mes rige (`PUT /api/comisiones/compras`, migración manual `060_comision_compras_vigencia.sql`, con historial de quién y cuándo); los meses anteriores se calculan con 0,01% y, sin elección, el 0,1% aplica a todos. Él no puede cambiarlo. También es una fila de la tabla del equipo, que solo incluye asesoras del portal: las ventas de otros vendedores de Odoo se informan debajo. Con 0,1%: septiembre 560.983,50; octubre 576.932,33; noviembre 806.966,74.
- La base es la venta neta sin IVA en COP; las notas crédito conservan su signo y reducen la comisión.
- Empaques muestra el mes de facturación y el mes calendario siguiente como pago previsto, sin asignar un día ni registrar un pago.

La tasa depende de la categoría de cada línea, también para las ventas de Vanesa. Su asignación al storefront no extiende el 2% de Empaques a productos de otras categorías.

`GET /api/comisiones/habitual` permite a cada asesora consultar únicamente su vendedor Odoo vinculado. Dirección y Super Admin pueden consultar el equipo o una asesora. La comisión habitual es informativa y permanece separada del bono plataforma del 0,5% y sus liquidaciones. Este release no requiere migraciones nuevas.

## Utilidad bruta en Gerencia

- **Descargas de Gerencia** (Dirección y Super Admin): Excel en Resumen ejecutivo, períodos personalizados, Rentabilidad (incluidas las unidades y el detalle por asesora), Analítica de ventas y Cartera. En Plataforma B2B se exportan todas las empresas con pedidos y todos los clientes facturados desde el portal, no solo los diez primeros de cada lista. No sumar facturación a pedidos.
- Rentabilidad y Cartera solicitan `vista=excel` al mismo API protegido con los filtros aplicados. Se genera el detalle completo de una sola lectura y se comprueban conteos y totales contra la consulta visible. El filtro de costos por revisar solo restringe el detalle. Cartera descarga únicamente el lado seleccionado y usa saldos al corte actual. El resto de los libros se genera localmente con la consulta ya autorizada. No se almacenan archivos en el portal.

- **Unidades de negocio**: Resumen ejecutivo (desplegable para los atajos de período), Analítica de ventas y Rentabilidad separan Imprima sin Empaques y Empaques por línea, incluso en facturas mixtas. La unidad depende de la rama Odoo 132, no del sitio, la asesora ni la comisión. Una categoría desconocida queda sin clasificar. Se conservan las notas crédito con su signo y los costos sin verificar dejan la utilidad pendiente.
- `GET /api/gerencia/finanzas` admite `unidad=imprima|empaques|pendiente` y `vista=unidades` para consultar solo el desglose. Sin unidad se mantiene el consolidado. Aplicar el filtro tras conciliar las facturas enteras y antes de comparar, agrupar y paginar. Los conteos de clientes y facturas por unidad no necesariamente son aditivos.

La utilidad bruta de ventas equivale al margen firmado de Odoo (`margin_signed`): venta neta sin IVA menos el costo registrado en cada línea de factura o nota crédito.

- Los servicios (productos Odoo de tipo `service`: rentas, mantenimientos, envíos, etc.) sin costo registrado se toman con costo cero por definición de Gerencia y no quedan por revisar.
- La mercancía con costo cero suma su venta completa como utilidad, igual que en Odoo, y se señala para revisión: KPI, aviso con la utilidad sin esas líneas, resumen de productos por revisar y filtro del detalle.
- Los costos ausentes, negativos, con cantidad cero o que no concilian con la línea o la cabecera siguen pendientes y dejan la utilidad total sin presentar.
- El filtro `pendientes_costo=1` lista mercancía con costo cero y costos pendientes; no cambia los KPI ni los resúmenes.
- La consulta se limita a la compañía activa del usuario Odoo de la integración (hoy INVERSIONES IMPRIMA SAS); no mezcla documentos de VALU OLIVEROS SAS.
- `GET /api/gerencia/finanzas` responde en formato compacto: `advisors`, `clients`, `products` y `costReview.products` llegan como `{ fields, rows }` y el cliente los reconstruye con `decodeFinancialReport`. `costReview` resume `zeroCostGoods*`, `zeroCostService*` y los productos por revisar con su categoría. En rangos de más de 62 días la evolución se agrupa por mes (`trendGranularity`).
- No se completan costos con el `standard_price` actual ni se modifica Odoo.

Conciliación de octubre de 2026: venta 607.606.414,28, costo 400.610.438,47 y utilidad 206.995.975,81, iguales a Odoo. De las 41 líneas con costo cero, 33 son servicios (7.123.920) y 8 mercancía por revisar (1.966.300). La respuesta de octubre pasó de 714.681 a 245.392 bytes.

## Productos y ventas por cliente

- "Ventas por cliente" (`/dashboard/productos-cliente`, antes "Productos por cliente") abre con todos los clientes facturados en Odoo en el período, estén o no en la plataforma: venta neta sin IVA, facturas, notas crédito, última factura y vendedor, con filtro por plataforma, búsqueda y Excel (Clientes y Mes a mes). `GET /api/gerencia/productos-cliente?vista=clientes&desde&hasta`, con lecturas agregadas. **Buscar** consulta además a los que no compraron en esas fechas y ordena todas las coincidencias por última factura antes de mostrar 50.
- También para asesoras, limitado a sus clientes asignados en Odoo (`res.partner.user_id` = su `odoo_user_id`; el buscador filtra y el detalle responde 403 si el cliente no es suyo; sin vendedor vinculado responde 409). Dirección, Super Admin y Compras ven todos. Sin costos ni márgenes.
- Por defecto consulta los últimos 12 meses. Atajos **Año a la fecha** (Bogotá) y **Año anterior**, o fechas personalizadas hasta dos años. La venta neta sin IVA de cada documento publicado se comprueba contra la suma de sus líneas (`-balance` en COP). El total con impuestos usa `amount_total_signed`. Las notas crédito restan en su fecha de emisión. El cambio mensual en pesos compara meses consecutivos del rango, incluidos los meses sin movimientos; los cortes parciales se identifican.
- Por producto: cantidad y venta netas, último precio unitario efectivo sin IVA y promedio ponderado del período (solo facturas). **Ver historial por factura** abre las líneas, con fecha, número, nota crédito o factura, unidad, cantidad, precio y subtotal. No se exponen costos ni márgenes.
- **Descargar Excel (.xlsx)** contiene Resumen mensual, Productos e Historial. El **PDF** incluye el resumen y los productos, con historial opcional. Ambos usan los datos de la consulta completa, no el filtro de la lupa, y se generan en el navegador sin modificar Odoo. **Archivos CSV para tarifas** conserva el archivo de trabajo y la plantilla para importar en Odoo.

## Gerencia: Imprima tradicional, Plataforma y Empaques por separado

- Cada línea de factura cuenta en una sola unidad: **Empaques** si su categoría está en Soluciones de Empaques (132 y descendientes), aunque se pida en el portal; **Plataforma B2B** si está vinculada a un pedido del portal; **Imprima tradicional** el resto. `unidad=imprima|plataforma|empaques|pendiente`. Las tres suman el consolidado de Odoo; los clientes no se suman, porque uno puede comprar en varias. Noviembre de 2026: 790.724.358,85 + 25.222.890 + 8.748.777 = 824.696.025,85.
- **Menú lateral** (Dirección y Super Admin): Gerencia, Imprima · Odoo, Empaques, Plataforma B2B, Comercial y Sistema. Cada línea agrupa sus opciones y empieza por su resumen. En el celular están en **Más**.
- **Resumen ejecutivo**: una tarjeta por línea con venta, variación, participación, utilidad, margen, costo, clientes, facturas y los clientes que más compraron (`vista=unidades`). Cada tarjeta abre la línea con el mismo período (`?desde&hasta`).
- **Imprima** (`/dashboard/gerencia/imprima`): indicadores, ventas por día o mes y los diez primeros clientes, asesoras y productos de `unidad=imprima`, con Excel y enlace al detalle en Rentabilidad.
- **Plataforma** (`/dashboard/gerencia/plataforma`): la analítica de la plataforma con la tabla de clientes montados (asesora, situación, pedidos, último pedido, facturado por la plataforma, otros canales, compra total y participación). La situación describe el período; Gerencia no ha definido umbrales de inactividad.
- **Empaques** (`/dashboard/gerencia/empaques`, `GET /api/gerencia/empaques?desde&hasta`, Dirección y Super Admin): cuadro por línea con fecha, cliente, marca o café, producto, cantidad, gramaje, costo, venta y utilidad, y Excel. La marca se lee de la descripción de la factura (renglón «CAFÉ …» o el texto tras el gramaje en los empaques de impresión digital) y se comparte solo dentro de la misma factura. Si Odoo no la tiene, queda «Sin registrar en Odoo».
- **Por definir**: líneas fuera de la categoría que parecen de Empaques (SKU 2300…, adaptación de empaque, envíos de Empaques y servicios de la misma factura). No suman; reclasificarlas se decide en Odoo y cambia la comisión.

## Analítica · Plataforma B2B con facturación en Odoo (v2.14.66)

- Misma selección de período que Rendimiento de asesoras (mes en curso, mes anterior, año a la fecha o fechas personalizadas, hasta 366 días), con comparación contra el período anterior equivalente.
- **Pedidos de la plataforma**: aprobados y no rechazados (mismo criterio de la liquidación), por fecha de creación en Bogotá. Antes contaba todos los pedidos creados, también borradores y rechazados.
- **Facturado en Odoo desde la plataforma**: líneas de facturas publicadas vinculadas a las órdenes de venta de pedidos del portal, sin IVA y menos notas crédito, y su **participación en la venta total** de Odoo. Se calcula con lecturas agregadas (`read_group`), que en noviembre y diciembre dan lo mismo que el cálculo línea por línea del informe financiero (25.222.890 y 1.451.948; sin líneas mixtas).
- Evolución de los 6 meses que terminan en el período (pedidos, facturado, ventas totales y participación) y listas de empresas con más pedidos y clientes con más facturado desde la plataforma. API: `GET /api/gerencia/plataforma?desde&hasta` (Dirección y Super Admin).

## Tablero comercial: detalle por indicador, ventas e informe PDF (v2.14.65)

- Cada número de "Clientes asignados en Odoo" (asignados, compraron este mes, al día, seguimiento, prioritarias, inactivos, sin compras) y "Oportunidades abiertas" abre la lista de esos clientes, con el mismo criterio del número: última compra, ritmo, facturado del mes y de 12 meses, estado, última gestión y enlace a "Ventas por cliente". "Alertas sin gestionar" filtra la lista de contacto.
- "Qué vendió y a quién" (`GET /api/comercial/tablero/ventas`): facturas del mes en curso con el nombre de la asesora en Odoo, por cliente (participación, facturas y notas crédito) y con sus productos (cantidad y valor). Sin costo ni margen. Suma lo mismo que "Ventas del mes". La asesora solo consulta las suyas y Dirección cualquiera, también desde la vista de equipo.
- "Generar informe PDF": imprime desde el navegador (Guardar como PDF) un informe con ventas, meta y proyección, clientes, a quién le vendió con sus productos principales, gestión del mes, recuperados y a quién contactar. Sin librerías nuevas.

## Leads: citas, clientes nuevos y metas (v2.14.63, migración 058)

- **Cita realizada**: casilla con fecha en el detalle del lead (no puede ser futura). Si el lead estaba en "Nuevo", pasa a "Contactado". Cuenta en el mes de la fecha de la cita.
- **Cliente nuevo**: la asesora vincula el lead con su cliente de Odoo (busca por nombre, NIT o correo; la asesora ve sus clientes y los que no tienen vendedor, Dirección todos). Es cliente nuevo cuando la primera factura publicada del cliente es del día de llegada del lead (hora Bogotá) o posterior; si es anterior queda como "ya era cliente" y no cuenta. Cuenta en el mes de esa primera factura y el lead pasa a "Convertido". Un cliente solo se vincula a un lead.
- La revisión de primeras facturas se hace al vincular y, para los vinculados sin factura, al consultar las metas (máximo cada 6 horas por lead).
- **Metas mensuales** (`metas_leads`): Dirección y Super Admin cargan por asesora el número de citas y de clientes nuevos en Leads › Metas del mes; vacío = sin meta. La asesora ve las suyas en "Mis leads".
- APIs: `GET/PUT /api/leads/metas`, `GET /api/leads/clientes-odoo`, y `PUT /api/leads` acepta `cita_at` y `odoo_partner_id`. Sin la migración 058 responden 409 y la pantalla lo avisa. La migración agrega un trigger para que el formulario público no pueda escribir estos campos.

## Leads: sitio web separado de la prospección (v2.14.54)

- El POST de leads asigna las nuevas solicitudes generales de Imprima a Estefanía Londoño si su perfil de asesora sigue activo. El identificador se resuelve en el servidor, nunca desde el formulario. La asignación queda en el historial y genera el aviso push habitual. No reasigna duplicados, prospección, contactos con asesora específica ni solicitudes de Empaques. Ante una falla de seguimiento se conserva la captura sin asignación. La respuesta pública solo incluye el ID del lead y el enlace de WhatsApp.

- En Leads, el selector "Sitio web / Prospección / Todos" (`filterByOrigin`) define los indicadores, el embudo, el origen y la lista. Dirección ve por defecto el sitio web y la asesora todos sus leads. La prospección (`registro_asesora`) no entra en el plazo de 2 horas (`isLeadOverdue`). "Gestión por asesora" cuenta ambos orígenes.
- "Nuevo lead" permite registrar el prospecto como Nuevo o Contactado (guarda `contactado_at` y el evento en el historial).

## Leads para asesoras, alertas afinadas y crédito (v2.14.53)

- Asesoras: "Mis leads" (`/dashboard/leads`) muestra solo los leads asignados a ellas (filtro en `GET/PUT /api/leads`; sin reasignar ni borrar). Cualquier perfil con acceso registra leads con "Nuevo lead" (`POST /api/leads/interno`, fuente `registro_asesora`): la asesora queda asignada; Dirección puede asignarlo. Evita duplicados por correo o teléfono (excepto descartados) y no envía correos de aviso. Dirección ve "Gestión por asesora" (leads, sin contactar, contactados, convertidos, descartados y respuesta media) y filtra por asesora.
- Alertas del tablero comercial: los pedidos confirmados en Odoo cuentan como actividad (un cliente que pidió y no le han facturado no queda inactivo; el ritmo se aprende de los pedidos si hay 3 o más). Pisos para recurrentes: seguimiento desde 21 días y prioritaria desde 45. Más de 180 días sin comprar es "Inactivo +6 meses", aparte de la prioridad diaria y del aviso de las 8 a. m.
- Asesoras sin "Catálogo" (no funcionaba en su perfil). "Powered by Tause" (texto, enlace a tause.co con UTM por ubicación) en el login, el pie de imprima.com.co y de Empaques, y `/instalar`.

## Tablero comercial, fase 2 (v2.14.52)

- Cierre automático: si el cliente vuelve a comprar después de la compra registrada al gestionar su alerta (`alertas_clientes_gestion.ultima_compra`), la alerta se cierra sola y el cliente cuenta como recuperado, con el valor comprado desde su regreso (`isRecovered`, `valueSince`).
- "Gestión del mes" en el tablero de cada asesora y en la vista de equipo: recuperados del mes y su valor, oportunidades abiertas, alertas sin gestionar y clientes gestionados en 30 días.
- Aviso push diario: cron de Vercel `0 13 * * 1-5` (8 a. m. de Bogotá, lunes a viernes) a `/api/internal/alertas-comerciales`, protegido con `CRON_SECRET`; a cada asesora con alertas sin gestionar le llega cuántas tiene y por cuál empezar. Requiere que la asesora active las notificaciones en Mi Perfil.

## Detalle de pedidos por facturar (v2.14.51)

- En el Resumen ejecutivo y en `/dashboard/por-facturar`, cada pedido se abre (botón con el nombre del pedido en escritorio, "Ver detalle" en el celular) y consulta en Odoo `GET /api/gerencia/pedido-por-facturar?id=<sale.order>` (Dirección y Super Admin, solo lectura): líneas con cantidad pedida, entregada, facturada y por facturar, valor por facturar, entregas pendientes y facturas en borrador del pedido.

## Tablero comercial (v2.14.49)

- `/dashboard/tablero-comercial`: la asesora ve su tablero ("Mi tablero comercial", también en la barra inferior del celular); Dirección y Super Admin ven el equipo y abren el de cada asesora. Ventas del mes (facturas por `invoice_user_id`) contra el mismo período del mes y del año anterior, tendencia (±5 %), meta mensual con cumplimiento y proyección al cierre; clientes asignados en Odoo (`res.partner.user_id`), cuántos compraron, al día, en seguimiento, prioritarios y sin compras en 18 meses; frecuentes que dejaron de comprar; alertas "A quién contactar" con motivo explicable.
- Ritmo por cliente (`src/lib/comercial/tablero.ts`): con 3 compras o más en 18 meses, mediana y rango normal p25–p75 de los intervalos; seguimiento al superar max(p75, mediana) y prioritaria al doblar la mediana. Sin ritmo: 30 y 60 días. Dirección puede fijar un umbral por cliente.
- Lectura en `tablero.server.ts` (solo lectura en Odoo, una sola lectura para todo el equipo, caché de 5 minutos). API `GET/POST/PUT /api/comercial/tablero` (tablero, gestión de alertas y metas/umbrales). La migración manual 057 crea `metas_comerciales`, `alertas_clientes_gestion` y `alertas_clientes_umbral`; sin ella el tablero funciona en solo lectura.

## Liquidación de plataforma (v2.14.48)

- `/dashboard/liquidacion-plataforma` (Dirección y Super Admin) calcula lo que Imprima paga por cliente de la plataforma según el acuerdo: cliente = empresa del portal desde el mes de su primer pedido aprobado; base = neto (sin IVA y menos notas crédito) facturado en Odoo en el mes calendario por líneas vinculadas a pedidos del portal; menos de $500.000 → $25.000, desde $500.000 → $50.000; con más de 2 meses calendario seguidos sin pedir no paga hasta que vuelva a pedir. Por defecto muestra el mes anterior (cerrado) para facturar; el mes en curso aparece como preliminar. Exporta CSV.
- Lógica pura en `src/lib/plataforma/liquidacion.ts`; lectura en `liquidacion.server.ts` (solo lectura en Odoo y Supabase); API `GET /api/plataforma/liquidacion?mes=YYYY-MM`.

## Seguimiento de leads (v2.14.47)

- `/admin/leads` y `/dashboard/leads` usan `LeadsDashboard` (propuesta de Leads): indicadores (sin contactar con plazo de 2 h, leads de 30 días vs los 30 anteriores, conversión con meta del 20 %, peso de Google Ads), embudo por estado que filtra, origen de los leads con su atribución, búsqueda, filtros en chips, vista Lista o Tablero y panel de detalle (acciones de WhatsApp, llamada y correo, estado, asesora, empaque personalizado, atribución y actividad). Lógica pura en `src/lib/leads/seguimiento.ts`.
- La migración manual 056 agrega `leads.asignado_a`, `leads.contactado_at` y la tabla `lead_eventos`. Sin ella, todo funciona salvo la asignación, el tiempo de respuesta y el historial de notas (el API responde `features.seguimiento=false` y la nota se guarda en `leads.notas`). Al asignar, la asesora recibe un aviso push.

## Propuesta de Gerencia: escritorio y PWA (v2.14.42)

- Menú agrupado (`src/lib/navigation/menu.ts`, sin JSX y probado contra `routeAccess`): Gerencia, Comercial, Operación y Sistema para Dirección; grupos equivalentes para Super Admin, asesoras, Compras, Cartera y Editor; el portal de clientes queda sin encabezados. Multi-rol fusiona grupos y quita repetidos. Alertas muestra el contador de notificaciones sin leer (`useUnreadNotifications`, una sola suscripción compartida con el encabezado).
- Buscador ⌘K / Ctrl K (`CommandPalette`, `<dialog>` nativo con `closedby="any"` y alternativa `useLightDismiss`): opciones del menú del rol y `GET /api/buscar` (pedidos y clientes del portal con la RLS de la sesión; clientes y productos de Odoo, solo lectura, según el rol). Enlaces directos: `/dashboard/productos-cliente?cliente=<id>` y `/dashboard/compras?producto=<id>`.
- Resumen ejecutivo: pestañas Resumen (`/dashboard`), Rentabilidad (`/dashboard/gerencia`), Cartera y Comisiones (`GerenciaTabs`); período Mes en curso / Mes anterior / Año a la fecha (`buildPeriodKpis`, sin consultas extra); gráfico de 12 meses con margen sobre las barras; "Requiere atención" (borradores, pedidos con más de 15 días sin facturar, cartera vencida a más de 90 días, mercancía con costo cero); cartera hoy con antigüedad; por facturar por asesora; pedidos con antigüedad y mes a mes plegado. `/dashboard/por-facturar` lista todos los pedidos con filtros en chips y los borradores.
- Celular (perfiles internos): barra inferior con 4 destinos (Dirección: Resumen, Ventas, Pedidos por facturar, Cartera) y "Más" con el perfil y el menú agrupado; indicadores en carrusel, gráfico de 6 meses y tablas como tarjetas. `--mobile-nav-offset` reserva el espacio de la barra.

## Resumen ejecutivo de Gerencia (v2.14.36)

- `/dashboard` para Dirección y Super Admin muestra arriba `ResumenEjecutivo` y deja el análisis detallado (`GerenciaFinanzas`) plegado; solo carga al abrirlo (se abre solo si la URL trae filtros). `/dashboard/gerencia` conserva la vista detallada completa.
- `GET /api/gerencia/resumen` (`loadExecutiveSummary`, caché 60 s, solo lectura con `read_group`): mes en curso comparado con el mismo período (día 1 a hoy) del mes anterior y del año anterior; mes a mes de 12 meses con variación vs mes anterior y vs mismo mes del año anterior; usa los totales de cabecera de Odoo (`amount_untaxed_signed`, `cost_total`, `margin_signed`) de facturas publicadas, incluidas notas crédito.
- Facturas en borrador: `account.move` en `draft` (facturas y notas crédito de clientes, no cuentan en ventas). Pendiente por facturar: Σ `untaxed_amount_to_invoice` de líneas `to invoice` de pedidos confirmados (saldo sin IVA, decisión de Gerencia), con los 10 pedidos de mayor saldo y el total por asesora. Por cobrar/pagar reutiliza `/api/gerencia/cartera` (cifra del tablero de Odoo).
- PWA: el aviso de instalación también aparece en computador cuando el navegador permite instalar (Chrome/Edge).

## PWA y notificaciones push (v2.14.34)

- El portal se puede instalar (Android, iPhone, escritorio): `public/manifest.webmanifest`, íconos en `public/pwa/`, service worker `public/sw.js` (push, clic que abre la ruta y página `/offline.html`; no guarda en caché páginas ni datos). `PwaHead` agrega manifest y metadatos solo en login, dashboard y admin; la landing y Empaques no son instalables.
- Guía pública para compartir: `https://b2b.imprima.com.co/instalar` (sin sesión, `noindex`). Muestra primero los pasos del dispositivo que la abre (iPhone/iPad con Safari › Compartir › Agregar a pantalla de inicio; Android; computador), avisa si se abrió dentro de otra app (WhatsApp, Gmail…), ofrece "Instalar ahora" donde el navegador lo permite y botones para compartir o copiar el enlace. El aviso de instalación de iPhone y Mi Perfil enlazan a esta guía.
- Cada usuario activa las notificaciones de su dispositivo en **Mi Perfil › Aplicación y notificaciones** (activar, desactivar, enviar prueba e instalar). En iPhone solo funcionan con el portal agregado a la pantalla de inicio (iOS 16.4+).
- Eventos: todos los de `enqueuePedidoNotifications` (mismo destinatario, título, descripción y ruta que la notificación interna: pedido por aprobar, aprobado, rechazado, procesado, pedidos de clientes de la asesora) y lead nuevo para Dirección (rol principal o extra). Un fallo de push nunca bloquea pedidos, leads ni correos.
- Suscripciones en `push_suscripciones` (migración manual 055, solo service role); 404/410 desactivan el dispositivo. Llaves en Vercel (Producción): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (sensible) y `VAPID_SUBJECT`. Sin llaves, el portal informa que no está configurado.

## Compras con proveedores y rol Compras

- `/dashboard/compras` (asesoras, Dirección, Super Admin y rol `compras`) busca productos y muestra el historial de órdenes de compra confirmadas (`purchase.order` en estado `purchase`/`done`) de los últimos 12 meses, por fecha de la orden y solo de la compañía activa de Odoo. Muestra costo más bajo (proveedor, fecha y orden), último costo, promedio ponderado por cantidad y el detalle.
- Costo unitario = `price_subtotal ÷ product_qty` (sin IVA, con descuentos), convertido a la unidad del producto (`uom.uom.factor`) y a COP con `purchase.order.currency_rate`. Se excluyen y avisan las líneas sin cantidad, sin costo (bonificaciones), sin fecha, sin tasa o con unidad no convertible. API: `GET /api/compras/historial?buscar=` y `?producto_id=` (solo lectura).
- Rol `compras` (migración manual 054): Compras con proveedores, Pedidos (lectura de todos, sin aprobar ni validar) y Catálogo con costos. No ve leads, comisiones ni Gerencia. La migración solo agrega políticas SELECT.

## Cuentas por cobrar y por pagar en Gerencia

- Desde v2.14.29, la cifra principal de cada lado es la de "facturas pendientes" del tablero de Contabilidad de Odoo (decisión de Gerencia): suma el valor total (`amount_total_signed`) de las facturas publicadas no pagadas o con pago parcial de los diarios de facturas, incluidas sus propias notas crédito. Las facturas con abonos cuentan por su valor completo. Los diarios que nunca han tenido facturas (solo notas crédito, p. ej. "Nota Crédito Electronica") se muestran aparte. El 2026-11-04 cuadró al peso con Odoo en por cobrar (897.365.461,25).
- La sección "Composición y antigüedad" concilia esa cifra con el saldo contable: abonos parciales, notas crédito de diarios dedicados y pagos/anticipos/otros asientos sin conciliar.
- Por decisión de Gerencia se excluye la cartera castigada que sigue abierta en Odoo: asiento `I/2025/12/0487` (id 235543; FAST COLOMBIA, ULTRA AIR y sin tercero, 169.057.255). La regla está en `EXCLUDED_WRITTEN_OFF_MOVES` y solo aplica si el id y el nombre del asiento coinciden.
- Saldo contable: saldos abiertos actuales (`amount_residual`) de las cuentas Odoo tipo por cobrar y por pagar, publicados hasta hoy, de la compañía activa del usuario de la integración. Es el mismo criterio del informe de antigüedad de Odoo, sin la cartera castigada excluida.
- Los anticipos configurados en esas cuentas se compensan en el saldo neto; la sección "Composición y antigüedad" muestra el saldo por cuenta contable.
- Antes del 2026-11-04 se sumaban también los saldos de VALU OLIVEROS SAS (+43.342.535 por cobrar y +254.242.053 por pagar). Al 2026-11-04, INVERSIONES IMPRIMA SAS: por cobrar 1.016.602.317,13 (clientes 1.045.569.929,00 menos anticipos de clientes 28.967.611,87) y por pagar 430.241.005,11 (proveedores 417.999.224,21 más otras cuentas por pagar 32.810.724,54 menos anticipos a proveedores 20.568.943,64).
- Las retenciones, impuestos y obligaciones laborales del PUC (clases 13, 23 y 24) no son cuentas tipo por cobrar o por pagar en Odoo y no se incluyen.

## Contabilidad / Administrativo: pagos de clientes (migración manual 059)

- Ejecutar `supabase/migrations/059_rol_contabilidad.sql` en Supabase antes de asignar `contabilidad` en Administradores. Reemplaza la propuesta de 059 anterior; no crea ni reasigna usuarios. Para limitar el acceso a pagos de clientes, asignar como rol principal sin roles extra.
- `contabilidad` abre `/dashboard/pagos-clientes`, sin acceso al tablero ni al API de Cartera. `cartera` conserva cuentas por cobrar, sin consulta de pagos. Dirección y Super Admin pueden consultar ambos módulos y son los únicos que ven cuentas por pagar.
- **Revisar comprobante de pago**: seleccionar un PDF original con texto de Universidad CES o ARIS Mining Segovia (uno por vez, hasta 10 MB, 20 páginas y 100 facturas). PDF.js lee las filas localmente y valida los totales impresos antes de consultar Odoo. No hay OCR, almacenamiento de archivos ni envío de los datos bancarios del PDF. Si hay referencias duplicadas, una tabla incompleta o un formato desconocido, usar la consulta manual y verificar el original.
- El navegador envía solo las referencias a `GET /api/gerencia/pagos-clientes?bases=1&facturas=...`. La comparación separa importes del PDF, cruces históricos y cálculos orientativos al peso. Valida cliente, NIT si figura, fecha, importe y saldo. El historial incluye todos los cruces, no necesariamente los de la remesa. Los diarios de retención verificados son 15 y 18 (renta), 19 (IVA) y 17 (ICA); 14 y 42 son bancos identificados. Los demás se presentan como otros cruces.
- La base de Odoo se contrasta con las líneas de producto. RTF de referencia: compras 2,5 % o servicios 4 % solo si los productos son de un mismo tipo; ReteIVA: 15 % del IVA identificado. El cálculo no determina si se supera una base mínima. No se asignan diferencias de ARIS a impuestos. Una coincidencia con la base acumulada del mismo día se señala sin redistribuirla. La tarifa observada de ICA no se guarda ni se toma como regla municipal.
- Verificación local de solo lectura con los PDFs originales: definir `PDF_CES` y `PDF_ARIS` con sus rutas y ejecutar `npm run test:pagos:integration`. No agregar los documentos ni sus datos bancarios al repositorio.
- Pegar texto del comprobante o referencias INIM. El navegador extrae hasta 100 referencias distintas y solo envía esos números a `GET /api/gerencia/pagos-clientes?facturas=...`. No se sube el PDF ni se registra un pago. Facturas de cliente publicadas de la compañía activa, en COP; saldo residual y cruces de `account.partial.reconcile` por diario de contrapartida. Cada importe es lo aplicado a esa factura, no el valor total del asiento.
- **Preparación contable (fase 2A)**: solo con un PDF completo del mismo cliente, todas las facturas abiertas por el importe íntegro, sin cruces, descuentos ni CREE. Los documentos ya cubiertos solo permiten consultar y descargar el histórico. Los lotes mixtos no generan propuestas parciales. En la consulta manual se puede descargar el histórico por factura, diario, fecha y asiento si se encontraron todas las referencias.
- El formulario es local y se descarta al salir o cargar otro PDF. Revisar las sugerencias de renta y ReteIVA, bases sujetas y fechas. La renta se puede acumular en una sola factura de igual cliente, fecha de Odoo y concepto, sin duplicar la base; no acumular si hay fechas discordantes. Los ajustes se anotan por concepto y requieren justificación. No se presume ninguna base mínima.
- **ReteICA**: solo si el PDF lo desglosa por factura se incluye automáticamente en la proyección. Se sugiere la tarifa por mil cuando la proporción con la base verificada es exacta (hasta tres decimales). Si falta tarifa, el importe del PDF es provisional: no se propone ese recibo ni se habilita el Excel. Confirmar la sede, el municipio, la base y la tarifa aplicable; no se deducen de la dirección de entrega. Se puede copiar la ubicación deliberadamente a las facturas indicadas con igual tarifa sugerida y ambos campos vacíos. No se guarda una tarifa por cliente.
- Comparar con el ingreso real en Banco de Occidente o Bancolombia y confirmar la fecha contable. No se compensan diferencias entre facturas. Antes de descargar se vuelven a consultar los saldos y bases en Odoo. Comprobar también en Odoo que no existan recibos aún sin cruzar: no se deducen del saldo. Excel local de revisión, no de importación, con resumen, saldos proyectados, retenciones (si aplican) y distribución del único recibo de caja. No se guardan borradores ni se envían datos del formulario al servidor.
- Si varias facturas pendientes conservan la misma tarifa sugerida y sus bases originales, se puede indicar la ubicación al inicio y aplicarla de forma explícita al grupo indicado. Si varía, se edita cada factura. Tras generar el Excel, «Consultar cruces y saldos en Odoo» vuelve a leer el lote: si dejó de estar abierto pasa a histórico o solo consulta. No confirma la conciliación bancaria.
- No es una conciliación bancaria ni una liquidación fiscal. El saldo cero no prueba confirmación bancaria. Un comprobante puede mostrar importes distintos por factura aunque el total coincida con Odoo. No modificar conciliaciones por una diferencia.
- Flujo confirmado para una futura automatización: recibos de las retenciones, luego recibo de caja por el neto ingresado y después conciliación bancaria. Base individual salvo acumulación confirmada del mismo día; ReteICA depende de la sede y del municipio aplicable, no de la dirección principal. Pendiente decidir entre archivo e integración directa. Ninguna de las dos vías de registro está habilitada.

## Bono Plataforma para asesoras

La migración `supabase/migrations/048_bono_plataforma_asesoras.sql` habilita el bono adicional del 0,5% desde septiembre de 2026.

- Solo participan empresas activas con asignación de asesora y al menos un usuario cliente activo.
- La base proviene exclusivamente de líneas facturadas en Odoo que estén vinculadas a pedidos originados en el portal.
- El cálculo usa el saldo firmado de líneas de producto sin IVA, validando que la moneda de compañía sea COP. No usa el total visual del portal ni incluye facturas completas cuando contienen ventas externas.
- Las notas crédito se buscan también por su factura original. Ajustes sin trazabilidad, líneas mixtas y saldos que requieren conciliación bloquean el cierre; no se prorratean ni se descartan silenciosamente.
- Las asesoras solo consultan su liquidación; Dirección y Super Admin revisan el equipo completo.
- Los periodos son provisionales durante el mes y solo se cierran después del corte en America/Bogota. Marcar pagada registra un pago externo, no ejecuta transferencias.
- Cada cierre congela nombres, importes y enlaces a líneas de Odoo. Reabrir conserva el cierre anterior en el historial; las transiciones son transaccionales y validan la versión revisada.
- Si la facturación o elegibilidad cambia después de revisar, el cierre exige actualizar y confirmar otra vez. La elegibilidad provisional se consulta con los accesos activos actuales.

Validación:

```bash
npm test
npm run test:bono:odoo
npm run test:bono:integration
npm run build
```

`test:bono:odoo` consulta datos reales de solo lectura y puede verificar la política aprobada antes del backfill. `test:bono:integration` requiere la migración 048 aplicada; las pruebas de cierre, RLS autenticada y reapertura requieren además validación funcional autorizada.

## Recuperación automática de perfil Auth

Se agregó una contingencia para el error **"Perfil no encontrado"** cuando el `auth.users.id` cambia pero `public.usuarios.auth_id` quedó desincronizado.

- Nueva función RPC: `enlazar_mi_usuario_por_email()` (SECURITY DEFINER).
- Esta función toma el email del JWT autenticado y relinka `usuarios.auth_id = auth.uid()` cuando encuentra el perfil por email.

Migración: `supabase/migrations/013_auto_enlace_perfil_por_email.sql`.

## Portales cliente (comprador/aprobador)

Mejoras implementadas en dashboard cliente:

- `Facturas`: vista con pedidos en ciclo de facturación (`aprobado`, `en_validacion_imprima`, `procesado_odoo`) y estado por pedido.
- `Soporte`: canales de contacto + tabla de pedidos recientes para escalar incidencias con contexto.
- `Reportes`: KPIs de últimos 60 días, distribución por estado y top sedes por volumen.
- Guard de acceso por rol en layout dashboard para bloquear rutas no habilitadas por perfil.

### Checklist de pruebas manuales (portal cliente)

1. Ingresar como `comprador`:
   - Ver menú: Catálogo, Mis Pedidos, Facturas, Soporte.
   - Confirmar que `/dashboard/aprobaciones` y `/dashboard/reportes` muestren mensaje de acceso no permitido.
2. Ingresar como `aprobador`:
   - Ver menú: Dashboard, Aprobaciones, Pedidos, Presupuestos, Reportes.
   - Confirmar que `/dashboard/catalogo` muestre acceso no permitido.
3. Validar visibilidad de precios por empresa/rol:
   - `mostrar_precios_comprador = false` oculta valores en Facturas/Reportes para comprador.
   - `mostrar_precios_aprobador = true|false` refleja cambio en vistas del aprobador.
4. Validar blindaje RLS de items:
   - Con `restringir_catalogo_portal = true`, insertar item no autorizado debe fallar en `pedido_items`.

## Hardening incremental de `/api/odoo/*`

Se aplicó una primera fase de blindaje sobre la superficie HTTP de Odoo para reducir exposición pública sin romper los flujos actuales del portal y del admin.

### Qué quedó protegido

- `/api/odoo/pricelists`, `/api/odoo/importar-clientes`, `/api/odoo/test`, `/api/odoo/config`, `/api/odoo/clientes` y `/api/odoo/categorias` ahora requieren sesión válida y rol interno autorizado.
- `/api/odoo/productos` mantiene soporte público solo para el catálogo abierto (`search` con límite acotado) y exige sesión para consultas contextualizadas por `partner_id`, `pricelist_id`, etiquetas o diagnóstico interno.
- Las consultas autenticadas a `/api/odoo/productos` validan además que el `partner_id` solicitado pertenezca a la empresa del usuario o a su cartera autorizada.

### Verificación local ejecutada

Sobre `http://localhost:3001` se validó lo siguiente:

- `/login` responde `200`.
- `/dashboard` sin sesión redirige a `/login` (`307`).
- `/api/odoo/productos?search=papel&limit=3` responde `200` como catálogo público.
- `/api/odoo/pricelists` sin sesión responde `401`.
- `/api/odoo/importar-clientes` sin sesión responde `401`.
- `/api/odoo/productos?partner_id=15&limit=1` sin sesión responde `401`.

### Riesgos residuales / siguiente fase

- Sigue pendiente verificar manualmente los flujos autenticados por rol (`super_admin`, `direccion`, `asesor`, `comprador`, `aprobador`) con credenciales locales reales.
- `src/app/admin/sincronizacion/page.tsx` todavía carga `odoo_configs` directo desde cliente; aunque RLS limita el acceso, la siguiente fase debería mover esa lectura sensible a backend y evitar exponer credenciales completas en UI.
- Falta endurecer validación de secretos/SSRF de Odoo y revisar si conviene retirar `/api/odoo` de `publicPaths` una vez que las excepciones públicas queden totalmente encapsuladas.
- Falta complementar este blindaje HTTP con endurecimiento de BD/RLS para cualquier nueva superficie administrativa que use `service role`.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
