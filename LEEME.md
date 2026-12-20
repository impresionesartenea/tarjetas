# App móvil «Tarjetas musicales»

Es una app web: la abres en Safari y la añades a la pantalla de inicio del iPhone.
- Escaneas el QR de una carta y la canción suena sin que se vea cuál es.
- Al final puedes pulsar «Revelar canción».
- Funciona también en Android.

**Modos de música** (se eligen en ⚙︎ Ajustes):
- **Deezer · 30 segundos**: no necesita ninguna cuenta. Es el modo por defecto.
- **Spotify · canción entera**: usa tu Spotify Premium. Suena en el propio móvil o en el altavoz que elijas.

## 1. Publicarla gratis en GitHub Pages (una sola vez, unos 5 minutos)
Safari solo deja usar la cámara en páginas con dirección `https://`. Por eso hay que publicarla en internet.

1. Crea una cuenta gratuita en github.com, si no la tienes.
2. Pulsa **+ → New repository**.
   - Nombre: `tarjetas`.
   - Déjalo como **Public**: GitHub Pages solo es gratis para repositorios públicos. En él solo va el código de la app, sin datos tuyos.
   - Pulsa **Create repository**.
3. En el repositorio recién creado, pulsa **uploading an existing file**. Arrastra **todos los archivos de esta carpeta `movil`** (no la carpeta, sino lo que hay dentro) y pulsa **Commit changes**.
4. Ve a **Settings → Pages**.
   - En *Build and deployment*, elige *Deploy from a branch*, rama **main**, carpeta **/(root)**.
   - Pulsa **Save**.
5. Espera uno o dos minutos. Tu app estará en: `https://TU-USUARIO.github.io/tarjetas/`

## 2. Imprimir las tarjetas para la app
En el generador de escritorio, dentro de **DISEÑO DE LA TARJETA**:
1. En «El QR abre», elige **App móvil (canción oculta)**.
2. Escribe la dirección de tu app, la del paso 1.5.
3. Genera el PDF e imprime.

Estos QR llevan la canción codificada, así que no se lee a simple vista. Funcionan de dos formas:
- con el botón **Escanear carta** de la app;
- con la cámara normal del iPhone, que abre la app directamente.

Las tarjetas que ya imprimiste con enlaces de Spotify o Deezer también se pueden escanear con la app. La diferencia es que las de Spotify, en el modo de 30 s, necesitan tener Spotify conectado.

## 3. Instalarla en el iPhone
Abre tu dirección en **Safari** y pulsa **Compartir → Añadir a pantalla de inicio**. Desde ahí se abre a pantalla completa, como una app más.

## 4. (Opcional) Conectar Spotify para canciones enteras
1. En developer.spotify.com, entra en tu app → **Editar**. En *Redirect URIs*, añade tu dirección exacta, con la barra final: `https://TU-USUARIO.github.io/tarjetas/`. Puedes dejar también la de `127.0.0.1` del generador; caben varias.
2. Abre la app **desde el icono de la pantalla de inicio**. El iPhone guarda los datos de la app instalada aparte de Safari, así que hay que conectar desde ahí.
3. Ve a ⚙︎ Ajustes, pega tu **Client ID** y pulsa **Conectar con Spotify**.

Para jugar:
- Ten la app de Spotify abierta (aunque sea en segundo plano). Si iOS la "duerme", la app te avisará: ábrela un momento y pulsa Reintentar.
- En Ajustes → «Dónde suena» puedes elegir un altavoz o el PC en vez del móvil.
- Ojo: la pantalla de bloqueo y el Centro de Control del iPhone sí muestran la canción que suena en Spotify. Con el modo de 30 s eso no pasa.

## Actualizar la app
Si cambias algún archivo, vuelve a subirlo al repositorio con *Add file → Upload files*. El móvil cogerá la versión nueva al abrirla con conexión.

---
Lector de QR: [jsQR](https://github.com/cozmo/jsQR) (licencia Apache 2.0, incluida en `jsQR-LICENSE.txt`).
