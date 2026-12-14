# Wurlitzer

Plataforma para que los clientes de un bar pidan canciones desde un link o un QR.
Esta es la versión prototipo: usa un catálogo de prueba y guarda todo en memoria.

## Cómo correrlo

```bash
npm install
npm start
```

- Clientes: http://localhost:3000/b/demo
- Panel del bar: http://localhost:3000/b/demo/panel (PIN `1234`)

Variables de entorno opcionales: `PORT`, `BAR_SLUG`, `BAR_NAME`, `BAR_PIN`.

## Publicar en Render

1. En Render: **New > Blueprint** y elige este repositorio. Render lee `render.yaml`.
2. Cuando lo pida, escribe el `BAR_PIN` (el PIN del panel del bar).
3. Al terminar, el link queda como `https://<tu-servicio>.onrender.com/b/demo`.

En el plan gratis el servicio se duerme si nadie lo usa por un rato y la cola se borra al reiniciar.

## Qué hace

**Página del cliente** (`/b/<bar>`)
- Busca en el catálogo (sin importar tildes ni mayúsculas) y pide una canción con su nombre y mesa.
- Ve lo que está sonando, la cola en tiempo real y el estado de sus pedidos.
- Aviso cuando empieza a sonar su canción.

**Panel del bar** (`/b/<bar>/panel`, protegido con PIN)
- Aprueba o rechaza pedidos, reordena la cola y pasa a la siguiente canción.
- Ajustes: aprobar antes de entrar a la cola (sí/no) y máximo de pedidos activos por persona.
- QR y link listos para imprimir o compartir.

Reglas: no se repite una canción que ya está sonando o en la cola, y cada persona tiene un límite de pedidos activos (2 por defecto).

## Plan

1. ✅ Página del cliente
2. ✅ Panel del bar
3. Probarlo en un bar (desplegar con link público y QR)
4. Conectar Spotify (búsqueda real y envío a la cola del bar)

## Estructura

- `server.js`: servidor Express + Socket.IO, rutas y API.
- `lib/bar.js`: lógica de la cola (pedidos, aprobación, límites).
- `lib/catalog.js`: catálogo de prueba (se reemplaza por Spotify en el paso 4).
- `public/`: páginas del cliente y del panel (HTML, CSS y JS sin build).
- `test/`: pruebas (`npm test`).

## Limitaciones del prototipo

- Los datos viven en memoria: se pierden al reiniciar el servidor.
- No reproduce música: el panel marca qué suena y la barra de progreso es simulada.
