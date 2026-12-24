# 🐺 El Lobo · El Pueblo Duerme

Juego en red local para jugar con familia y amigos desde el móvil, sin cartas ni narrador humano: la pantalla del ordenador hace de narrador con voz en español.

## ▶️ Cómo ejecutarlo (para cualquier amigo)

Necesitas: un ordenador con [Node.js](https://nodejs.org/) (versión LTS o superior) y los móviles en la **misma red Wi-Fi** que el ordenador. La primera instalación necesita internet; después, todo funciona en local y los móviles no gastan datos.

**Opción rápida en Windows:** descarga el ZIP de este repositorio, descomprímelo y haz doble clic en `iniciar.bat`. Si Windows pregunta si permites el acceso de Node.js a la red privada, acepta.

**Opción con terminal (Windows, macOS o Linux):**

```bash
git clone https://github.com/GonzaloRes/el-lobo-pueblo-duerme.git
cd el-lobo-pueblo-duerme
npm install
npm start
```

Después:

1. Abre en el ordenador **http://localhost:3001/organizador** (la pantalla grande del narrador).
2. Cada jugador escanea el **código QR** de esa pantalla con su móvil (o abre la dirección que sale debajo del QR), escribe su nombre y pulsa **«Entrar al pueblo»**.
3. Cuando haya al menos 4 jugadores, ajusta los papeles si quieres y pulsa **«Empezar la partida»**.

Notas: usa el puerto **3001** (si está ocupado, cierra el otro programa o arranca con otro puerto: `PORT=3002 npm start` en macOS/Linux, o `$env:PORT='3002'; npm start` en Windows PowerShell). Para parar el servidor, cierra su ventana o pulsa Ctrl+C.

## Cómo jugar

1. **Doble clic en `iniciar.bat`** (o `npm install` y luego `npm start`). Se abre solo la pantalla del organizador en `http://localhost:3001/organizador`.
2. Cada jugador abre en su móvil la dirección que muestra la pantalla (o escanea el código QR grande). Escribe su nombre y pulsa **«Entrar al pueblo»**. Todos debéis estar en la misma red Wi-Fi.
3. El organizador enciende/apaga papeles (Vidente, Bruja, Cazador, Protector, Cupido, Niña/Espía, Anciano, Lobo Alfa), elige cuántos Lobos hay o pulsa **«Reparto recomendado»**, y pulsa **«Empezar la partida»** (mínimo 4 jugadores).
4. Cada teléfono reparte un papel secreto: se mantiene pulsado para verlo y se tapa solo al soltar. El botón **+ Info (Mi papel)** explica todo en frases cortas.
5. La voz guía la noche en orden: Cupido → Protector → Vidente → Lobos → Niña → Bruja → amanecer → debate y votación. El organizador puede probar/cambiar la voz, repetir el último mensaje, saltar una fase si alguien se queda sin batería, o reiniciar.

Si también quieres jugar, entra como jugador desde otro teléfono o desde una pestaña aparte: la voz suena en la pantalla del organizador.

## Papeles

- **Lobos (🐺) / Lobo Alfa:** votan la víctima de noche; el Alfa puede, una sola vez, convertirla en lobo.
- **Vidente (🔮):** cada noche sabe si un jugador es lobo o del pueblo.
- **Bruja (🧪):** Poción de Vida y Poción de Muerte, una vez cada una en toda la partida.
- **Protector (🛡️):** protege a alguien cada noche (no dos noches seguidas).
- **Cazador (🏹):** al caer, un disparo final.
- **Cupido (💘):** enamora a dos en la primera noche; si uno muere, el otro muere de pena.
- **Niña/Espía (👧):** recibe una pista anónima de noche.
- **Anciano (🧓):** dos vidas contra los lobos; si muere por votación, el pueblo pierde sus poderes especiales.
- **Aldeanos:** rellenan el resto; su voto de día es su poder.

## Notas

- Puerto **3001** (no choca con otros juegos en el 3000). Todo el mundo en la misma Wi-Fi.
- Si alguien bloquea el móvil o recarga la página, vuelve a entrar solo con su nombre guardado y conserva su papel.
- Sin cuentas ni internet en los móviles: el servidor corre en tu ordenador.
