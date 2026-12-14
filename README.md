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

## Conectar Spotify

1. En https://developer.spotify.com/dashboard crea una app (marca **Web API**).
   - **Redirect URI:** `https://<tu-servicio>.onrender.com/auth/spotify/callback`
   - La cuenta dueña de la app debe ser **Premium** (regla de Spotify desde 2026).
   - Si la cuenta del bar es otra, agrégala en **User Management** (modo desarrollo permite hasta 5 usuarios).
2. En Render, en **Environment**, agrega `SPOTIFY_CLIENT_ID` y `SPOTIFY_CLIENT_SECRET`.
3. En el panel del bar, toca **Conectar Spotify** e inicia sesión con la cuenta Premium del bar.
4. Deja Spotify abierto y sonando en el equipo del bar.

Con Spotify conectado:
- Los clientes buscan en Spotify (hasta 10 resultados por búsqueda).
- Los pedidos aprobados se mandan **de a uno** a la cola de Spotify, así el resto se puede reordenar o rechazar en el panel.
- "Sonando ahora" se sincroniza cada 5 segundos con el reproductor. Si suena la lista del bar, aparece como "Música del bar".
- El botón del panel salta la canción en Spotify.

Si `PUBLIC_URL` está definida, se usa para armar el Redirect URI; si no, se toma del dominio de la petición.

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
3. ✅ Publicado en Render
4. ✅ Conectar Spotify (búsqueda real y envío a la cola del bar)

## Estructura

- `server.js`: servidor Express + Socket.IO, rutas y API.
- `lib/bar.js`: lógica de la cola (pedidos, aprobación, límites).
- `lib/catalog.js`: catálogo de prueba (se usa cuando Spotify no está conectado).
- `lib/spotify.js`: conexión con la API de Spotify del bar.
- `public/`: páginas del cliente y del panel (HTML, CSS y JS sin build).
- `test/`: pruebas (`npm test`).

## Limitaciones del prototipo

- Los datos viven en memoria: se pierden al reiniciar el servidor.
- Sin Spotify no reproduce música: el panel marca qué suena y la barra de progreso es simulada.
- La conexión con Spotify vive en memoria: si el servidor se reinicia (en el plan gratis de Render, tras un rato sin uso), hay que volver a conectar Spotify desde el panel.
