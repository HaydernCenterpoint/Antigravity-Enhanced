<p align="center">
  <a href="../README.md">English</a> ·
  <a href="README.vi.md">Tiếng Việt</a> ·
  <a href="README.zh.md">简体中文</a> ·
  <strong>Español</strong> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.hi.md">हिन्दी</a>
</p>

<p align="center">
  <img src="../assets/antigravity-enhanced-logo.svg" alt="Antigravity Enhanced" width="260" />
</p>

<h1 align="center">Antigravity Enhanced</h1>

<p align="center">
  Motor visual de vidrio esmerilado <strong>Zero-ASAR</strong> para <strong>Antigravity</strong>: 16 temas Material 3 Expressive, modo Acrylic <strong>Fondo de escritorio (Desenfocado)</strong> de Windows, carga local en streaming de imágenes y videos de hasta 512&nbsp;MiB, detección automática de Steam Wallpaper Engine, estilizado instantáneo de Swarm UI y aplicación nativa de escritorio sin marcos para Windows.
</p>

<p align="center">
  <img alt="Zero-ASAR" src="https://img.shields.io/badge/Zero--ASAR-100%25%20Seguro-34A853?style=flat-square" />
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/Dependencias-0%20paquetes%20npm-4285F4?style=flat-square" />
  <img alt="Node.js 18+" src="https://img.shields.io/badge/Node.js-%3E%3D18%20(22%2B%20LTS)-FBBC04?style=flat-square" />
  <img alt="16 Theme Presets" src="https://img.shields.io/badge/Temas-16%20Presets-EA4335?style=flat-square" />
  <img alt="6 Languages" src="https://img.shields.io/badge/Idiomas-6%20UI%20y%20Docs-4285F4?style=flat-square" />
  <a href="../LICENSE"><img alt="GPL-3.0 License" src="https://img.shields.io/badge/Licencia-GPL--3.0-34A853?style=flat-square" /></a>
</p>

<p align="center">
  <a href="#demostración-del-producto">Demostración</a> ·
  <a href="#inicio-rápido">Inicio rápido</a> ·
  <a href="#matriz-de-funciones">Funciones</a> ·
  <a href="#16-temas-de-diseño">16 Temas</a> ·
  <a href="#carga-local-y-wallpaper-engine">Fondos</a> ·
  <a href="#arquitectura-y-seguridad-zero-asar">Arquitectura</a> ·
  <a href="#estructura-del-proyecto-y-demo">Directorio</a> ·
  <a href="#desinstalación-y-solución-de-problemas">Desinstalar</a>
</p>

---

## Demostración del producto

<p align="center">
  <a href="media/antigravity-enhanced-promo.mp4">
    <img src="media/promo-preview.gif" alt="Antigravity Enhanced — Vista previa promocional de transformación Antes → Después del espacio de trabajo Antigravity" width="100%" />
  </a>
</p>

<p align="center">
  <strong>
    <a href="media/antigravity-enhanced-promo.mp4">Ver video promocional completo de 28s — 1920×1080 @ 60fps (H.264 + Banda sonora AAC Estéreo)</a>
  </strong>
  &nbsp;·&nbsp;
  <a href="media/README.md">Explorar el directorio de medios demo y capturas en alta resolución</a>
  <br />
  <sub>Transformación Antes → Después en 6 actos del espacio de trabajo Antigravity: interfaz monocroma plana → onda prismática de 4 colores → Midnight Glass + Swarm Side Panel esmerilado → Sakura + Quick Panel M3 en vivo → Crimson Customizations con desvanecimiento progresivo → App nativa de escritorio con 16 temas y carga local de 512 MiB.</sub>
</p>

### Galería visual

<p align="center">
  <a href="media/antigravity-workspace-midnight.png">
    <img src="media/antigravity-workspace-midnight.png" alt="Espacio de trabajo Antigravity — Midnight Glass + Swarm Side Panel esmerilado" width="100%" />
  </a>
  <br />
  <strong>Espacio de trabajo Antigravity — Midnight Glass + Swarm Side Panel esmerilado</strong><br />
  <sub>Renderizado real con hojas de estilo y runtime compilados sobre fondo aurora encuadrado bajo la barra superior de <code>30px</code>: barra lateral y burbujas esmeriladas, diff <code>+42 -8</code> + botón <code>Review</code>, compositor flotante (<code>Extra High</code> animado en 4 colores, anillo de contexto blanco, indicador <code>Turbo</code> rojo) y Swarm UI Side Panel con bordes orbitales de 4 colores.</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="media/antigravity-workspace-sakura.png">
        <img src="media/antigravity-workspace-sakura.png" alt="Espacio de trabajo Antigravity — Sakura Glass + Quick Panel M3 en vivo" width="100%" />
      </a>
      <br />
      <strong>Vidrio esmerilado Sakura + Quick Panel M3 en vivo</strong><br />
      <sub>Fondo crepuscular de cerezos en flor, barra lateral y conversación con vidrio rosado y Quick Panel translúcido abierto en vivo (<code>Sakura ✓</code>, 16 temas desplazables, deslizador <code>Glass Blur</code>, Custom CSS y <code>Open Setting ↗</code>).</sub>
    </td>
    <td width="50%" valign="top">
      <a href="media/antigravity-customizations-fade.png">
        <img src="media/antigravity-customizations-fade.png" alt="Crimson Customizations — Desvanecimiento progresivo bajo cabecera fija" width="100%" />
      </a>
      <br />
      <strong>Crimson Customizations — Desvanecimiento progresivo de cabecera fija</strong><br />
      <sub>Vidrio esmerilado borgoña obsidiana sobre ondas carmesí donde las tarjetas de plugins/Marketplace se disuelven suavemente al deslizarse bajo la cabecera fija de búsqueda y pestañas.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="media/studio-presets-dark.png">
        <img src="media/studio-presets-dark.png" alt="Config Studio Modo Oscuro — Galería de 16 temas" width="100%" />
      </a>
      <br />
      <strong>Config Studio Modo Oscuro — Galería de 16 Temas</strong><br />
      <sub>Aplicación de escritorio sin marcos con emblema prismático <strong>A + Enhanced</strong>, tipografía Google Sans, filtros <code>All (16) / Dark (12) / Light (4)</code>, indicador <code>CDP</code> en vivo y selector de 6 idiomas.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="media/studio-sakura-crimson.png">
        <img src="media/studio-sakura-crimson.png" alt="Armonización dinámica de color Sakura y Crimson" width="100%" />
      </a>
      <br />
      <strong>Armonización Dynamic Color en vivo (Sakura y Crimson)</strong><br />
      <sub>Sincronización tonal inmediata de Material 3 en navegación, interruptores, tipografía y deslizadores de vidrio esmerilado (desenfoque y opacidad).</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="media/studio-light-mode.png">
        <img src="media/studio-light-mode.png" alt="Config Studio Material 3 Modo Claro" width="100%" />
      </a>
      <br />
      <strong>Material 3 Modo Claro y sincronización Windows 11 DWM</strong><br />
      <sub>Superficies claras nítidas sincronizadas automáticamente con la barra de título nativa DWM de Windows 11 y temas claros verificados WCAG AA como <code>Sakura Dawn</code>.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="media/studio-wallpaper-upload.png">
        <img src="media/studio-wallpaper-upload.png" alt="Carga local de imágenes y videos + Asesor de recursos + Eco Video" width="100%" />
      </a>
      <br />
      <strong>Carga local (512 MiB) y Asesor de recursos de hardware</strong><br />
      <sub>Zona de arrastrar y soltar con interruptor <code>Apply immediately</code>, botón de 1 clic <code>Fondo de escritorio (Desenfocado)</code>, telemetría VRAM de GPU en vivo y conversión no destructiva a <code>Convert to Eco Video</code>.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <a href="media/quick-panel-showcase.png">
    <img src="media/quick-panel-showcase.png" alt="Detalle del Quick Panel M3 Expressive integrado" width="100%" />
  </a>
  <br />
  <strong>Detalle del Quick Panel M3 Expressive integrado</strong><br />
  <sub>Quick Panel flotante translúcido (<code>Ctrl+Shift+Alt+T</code> o engranaje blanco <code>⚙</code> inferior derecho) con los 16 temas desplazables, modo <code>Fondo de escritorio (Desenfocado)</code>, deslizador de desenfoque de vidrio, interruptor Custom CSS y botón <code>Open Setting ↗</code>.</sub>
</p>

---

## Inicio rápido

Elige cualquiera de las dos rutas sin fricción: **sin `npm install`**, **sin parchear `app.asar`** y con **desinstalación reversible en 1 clic**.

### Opción 1: Instalador de 1 clic para Windows (Recomendado)

Abre **PowerShell** y ejecuta este único comando (no requiere Git):

```powershell
irm https://raw.githubusercontent.com/HaydernCenterpoint/Antigravity-Enhanced/main/install.ps1 | iex
```

**¿Prefieres el archivo ZIP local?** Descarga el repositorio desde [GitHub](https://github.com/HaydernCenterpoint/Antigravity-Enhanced), descomprímelo y haz doble clic en **[`install.cmd`](../install.cmd)** (invoca [`install.ps1`](../install.ps1) en modo local).

El instalador automatiza todo el proceso:
1. Verifica **Node.js `>= 18`** (recomendado `22+` LTS para WebSocket/CDP nativo) y ofrece instalarlo vía `winget` si falta.
2. Instala limpiamente en `%LOCALAPPDATA%\AntigravityEnhanced` (mediante `git` o descarga directa ZIP sin Git).
3. Compila la aplicación nativa independiente de Windows (**`dist/Antigravity Enhanced.exe`**) y crea accesos directos en Escritorio y Menú Inicio.
4. Detecta automáticamente tus bibliotecas de **Wallpaper Engine** (Steam e instalaciones independientes) en discos y Registro.
5. Respalda tus accesos directos `.lnk` originales de Antigravity y activa el **Inicio automático silencioso**.
6. Inicia el demonio de Config Studio (`http://127.0.0.1:19420`), aplica el tema de inmediato vía CDP y abre la aplicación nativa de escritorio.

### Opción 2: Instalar mediante el Agente de IA de Antigravity

Pega esta instrucción de 1 línea directamente en el **chat de IA de Antigravity**:

> Instala Antigravity Enhanced desde `https://github.com/HaydernCenterpoint/Antigravity-Enhanced` siguiendo `INSTALL_AGENT.md` (`node cli/install-plugin.mjs --agent --json`), verifica `http://127.0.0.1:19420/api/health` y `dist/Antigravity Enhanced.exe`, e informa el resumen en JSON.

Para automatización determinista, CI o simulaciones de solo lectura, consulta **[`INSTALL_AGENT.md`](../INSTALL_AGENT.md)** o ejecuta:

```bash
node cli/install-plugin.mjs --agent --json
# Sonda de solo lectura sin efectos secundarios en disco, accesos directos ni procesos:
node cli/install-plugin.mjs --agent --json --dry-run
```

---

## Matriz de funciones

| Capacidad | Detalles clave |
| --- | --- |
| **16 Temas de diseño** | 12 oscuros + 4 claros con contraste WCAG AA verificado, chips de filtro `All / Dark / Light` y armonización Dynamic Color en vivo. |
| **Cobertura completa de vidrio esmerilado** | Estilizado uniforme en el área principal, barra lateral unificada de Projects, Automations, Customizations (con desvanecimiento progresivo bajo la cabecera fija), diálogos, tooltips y Custom CSS con recarga en caliente. |
| **Modo Fondo de escritorio (Desenfocado)** | Translucidez en vivo estilo Acrylic: selecciona **Fondo de escritorio (Desenfocado)** en el Quick Panel o Config Studio para difuminar suavemente y ver a través hacia tu fondo de pantalla real de Windows sin halos blancos en los bordes. |
| **Encuadre exacto bajo la barra superior** | El fondo comienza justo debajo de la barra de menú superior (`--atelier-wp-top`) con recorte sincronizado para Browser Side Panel y terminales `xterm` aislados en GPU sin lag. |
| **Carga local de imágenes y videos** | Arrastrar y soltar o selección múltiple con **12 formatos** hasta **512 MiB**, streaming sin búfer en RAM, progreso XHR en vivo, miniaturas automáticas de video y aplicación inmediata. |
| **Descubrimiento automático de Wallpaper Engine** | Escaneo sin configuración en el Registro de Windows, unidades `C:`–`Z:`, `libraryfolders.vdf`, instalaciones independientes, procesos activos y `config.json`. |
| **Asesor de recursos y Eco MP4** | Perfilado automático de hardware (CPU/RAM/VRAM), 10 verificaciones de riesgo, conversión Eco H.264 MP4 en 1 clic (`720p24` / `1080p30` / `1440p30`) con **Reversión** sin pérdida y pausa automática `ecoMode` al minimizar. |
| **App nativa de escritorio para Windows** | Host C# WebView2 compilado sin dependencias externas (`dist/Antigravity Enhanced.exe`), marca prismática **A + Enhanced**, tipografía Google Sans / Google Sans Code, sincronización DWM claro/oscuro y foco de instancia única. |
| **Swarm UI instantáneo y selector de modelos** | Monitor CDP pasivo (`Target.setDiscoverTargets`) aplica estilos a iframes Swarm en `<500ms` con borde orbital de 4 colores; logos SVG de proveedores, panel inline `Orchestrator`, texto animado de 4 colores en esfuerzo máximo y cuota real de cuenta. |
| **Quick Panel y sincronización en 6 idiomas** | Panel flotante translúcido (`Ctrl+Shift+Alt+T` o engranaje blanco `⚙`) con los 16 temas desplazables y sincronización bidireccional en vivo entre **EN, VI, ZH, ES, FR, HI**. |

---

## 16 Temas de diseño

Los 16 temas integrados en [`src/themes/presets.mjs`](../src/themes/presets.mjs) cumplen con el estándar **WCAG AA** (`>= 4.5:1`) tanto en superficies de vidrio esmerilado como sólidas.

| Tema | ID | Modo | Paleta de 4 colores | Notas visuales |
| --- | --- | :---: | --- | --- |
| **Midnight Glass** | `midnight-glass` | Oscuro | `#090D16` · `#111827` · `#38BDF8` · `#E2E8F0` | Vidrio esmerilado zafiro profundo con bordes especulares nítidos |
| **Obsidian Slate** | `obsidian-slate` | Oscuro | `#0B0C10` · `#161821` · `#818CF8` · `#F1F5F9` | Grafito oscuro neutro con sutiles acentos índigo |
| **Tokyo Night** | `tokyo-night` | Oscuro | `#1A1B26` · `#24283B` · `#7AA2F7` · `#C0CAF5` | Paleta índigo clásica Tokyo Night con destellos azul-violeta |
| **Sakura** | `sakura` | Oscuro | `#140D15` · `#1F1422` · `#F472B6` · `#FCEEF5` | Acentos rosa flor de cerezo sobre cristal ciruela nocturno |
| **Crimson** | `crimson` | Oscuro | `#12090C` · `#1E1015` · `#F43F5E` · `#F9ECEF` | Reflejos rojo rubí intenso sobre vidrio borgoña obsidiana |
| **Catppuccin Mocha** | `catppuccin-mocha` | Oscuro | `#1E1E2E` · `#26263A` · `#CBA6F7` · `#CDD6F4` | Lienzo aterciopelado Catppuccin Mocha con lavanda pastel |
| **Dracula** | `dracula` | Oscuro | `#282A36` · `#313444` · `#BD93F9` · `#F8F8F2` | Clásico pizarra Dracula con violeta eléctrico y rosa neón |
| **Rosé Pine** | `rose-pine` | Oscuro | `#191724` · `#1F1D2E` · `#EBBCBA` · `#E0DEF4` | Rosa empolvado suave e iris sobre pino crepuscular |
| **Gruvbox Dark** | `gruvbox` | Oscuro | `#1D2021` · `#282828` · `#FABD2F` · `#EBDBB2` | Espresso retro cálido con ámbar dorado y crema tostada |
| **Cyberpunk** | `cyberpunk` | Oscuro | `#0D091A` · `#17102B` · `#FF2E97` · `#F3ECFF` | Magenta neón eléctrico y cian cibernético sobre vacío synthwave |
| **Emerald Forest** | `emerald` | Oscuro | `#091512` · `#10221D` · `#34D399` · `#E6F7F1` | Acentos esmeralda jade intenso sobre cristal verde bosque |
| **Amethyst** | `amethyst` | Oscuro | `#110D1D` · `#1B142E` · `#A855F7` · `#F1ECFC` | Brillo amatista real suspendido sobre cristal índigo cósmico |
| **Frosted Daylight** | `frosted-daylight` | Claro | `#F3F6FB` · `#FFFFFF` · `#2563EB` · `#0F172A` | Vidrio diurno luminoso con acentos azul cobalto limpios |
| **Warm Paper** | `warm-paper` | Claro | `#F7F4EC` · `#FFFDF8` · `#B94F2A` · `#1E1A16` | Papel marfil cálido con acentos terracota para sesiones largas |
| **Nord Snow** | `nord-snow` | Claro | `#ECEFF4` · `#F8FAFC` · `#4C6F99` · `#2E3440` | Paleta nórdica nevada con acentos azul escarcha equilibrados |
| **Sakura Dawn** | `sakura-day` | Claro | `#FFF5F8` · `#FFFFFF` · `#DB2777` · `#2A1220` | Cristal claro de cerezo al amanecer con rosa intenso nítido |

---

## Carga local y Wallpaper Engine

### Fondo de escritorio (Desenfocado) — Modo Acrylic

¿Quieres un efecto translúcido Windows Acrylic al instante sin subir archivos ni instalar Wallpaper Engine? Selecciona **`Fondo de escritorio (Desenfocado)`** en el **Quick Panel** o en **Config Studio**:

- **Transparencia hacia tu escritorio real de Windows:** Resuelve automáticamente tu fondo de pantalla activo de Windows (con respaldo de vista previa de Wallpaper Engine), lo transmite vía `/api/desktop-wallpaper` y blobs CDP, y aplica desenfoque con sobre-escaneo para eliminar cualquier halo blanco en los bordes.
- **Control total del vidrio:** Respeta fielmente tus ajustes de desenfoque, opacidad de superficie, atenuación de fondo, encuadre `--atelier-wp-top` y recorte del Browser Side Panel.

### Especificaciones de carga local de imágenes y videos

**No necesitas Wallpaper Engine** para usar fondos animados o de alta resolución. Arrastra archivos locales directamente a Config Studio (`POST /api/wallpapers/upload?apply=1|0`):

- **12 formatos compatibles:**
  - **Imágenes (7):** `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.bmp`
  - **Videos (5):** `.mp4`, `.webm`, `.mov`, `.m4v`, `.mkv`
- **Tamaño máximo:** **512 MiB** por archivo (`536,870,912` bytes), validado en `Content-Length` y flujos fragmentados con protección HTTP `413`.
- **Streaming con contrapresión sin uso de RAM:** Los datos binarios se escriben directamente en `.tmp-uploads/*.part` dentro del volumen del Vault y se mueven atómicamente en O(1), con limpieza garantizada ante cancelaciones o errores.
- **Miniaturas automáticas y reproducción Range 206:** Los videos subidos generan automáticamente una miniatura JPEG de 640px (`preview.jpg` vía `ffmpeg`, degradación segura si no existe) y se transmiten mediante HTTP `206 Partial Content` con caché inmutable `ETag`.
- **Recomendaciones Eco inteligentes:** Los contenedores pesados (`.mkv`, `.mov`) o videos 4K/60fps reciben una alerta del **Asesor de recursos** con conversión en 1 clic a Eco H.264 MP4 (`libx264`, `yuv420p`, `-an`, `+faststart`) y opción **Revertir** sin pérdida.

### Detección automática de Wallpaper Engine

Si tienes Steam o Wallpaper Engine independiente, [`src/wallpaper/discovery.mjs`](../src/wallpaper/discovery.mjs) detecta tu biblioteca en `<50ms` (caché TTL de 30s) combinando 6 fuentes:

1. **Registro de Windows:** Consulta `HKCU\Software\Valve\Steam`, `HKLM\SOFTWARE\WOW6432Node\Valve\Steam`, `HKLM\SOFTWARE\Valve\Steam`, `Uninstall\Steam App 431960` y `HKCU\Software\WallpaperEngine`.
2. **Escaneo multiunidad (`C:\`–`Z:\`):** Verifica las unidades lógicas montadas buscando raíces de Steam, `SteamLibrary`, Workshop `431960` y carpetas independientes de Wallpaper Engine sin rastreos recursivos lentos.
3. **Análisis de `libraryfolders.vdf`:** Resuelve iterativamente todos los manifiestos de bibliotecas Steam en unidades secundarias.
4. **Detección de procesos activos:** Inspecciona `wallpaper64.exe` / `wallpaper32.exe` en ejecución para deducir rutas personalizadas.
5. **Lectura de `config.json`:** Recupera fondos activos del escritorio (`selectedwallpapers`), listas de reproducción, carpetas personalizadas y `browser.folders`.
6. **Soporte completo de escenas y Workshop:** Importa `video`, `web`, `scene-spritesheet` y `scene.pkg` (compositor multicapa v5 + `Capture Exact (WE)`), además de búsqueda directa por URL o ID de Steam Workshop.

---

## Arquitectura y seguridad Zero-ASAR

Antigravity Enhanced está diseñado para ser **100% no destructivo** frente a actualizaciones de Antigravity y auditorías de seguridad:

- **Garantía Zero-ASAR:** Nunca altera `app.asar`, binarios de Antigravity, bases de datos internas ni `~/.gemini/config/config.json`.
- **0 dependencias externas de npm:** Construido íntegramente con módulos nativos de Node.js — sin `node_modules` ni riesgo en cadena de suministro.
- **0 sumideros de inyección HTML:** Auditado estrictamente sin `innerHTML`, `outerHTML` ni `insertAdjacentHTML` en Studio, CLI y runtime.
- **Plano de control solo local (Loopback):** Config Studio escucha únicamente en `127.0.0.1:19420` con listas blancas estrictas de `Host` / `Origin` y protección contra Path Traversal.
- **Accesos directos reversibles:** Los archivos `.lnk` originales de Antigravity se respaldan en `.atelier-data/backups/autostart-shortcuts.json` antes de envolverlos y se restauran exactamente al desinstalar.

```text
+-----------------------------------+      HTTP / SSE (127.0.0.1:19420)      +-------------------------------+
|  App Nativa de Escritorio (WV2)   | <------------------------------------> |  Demonio Config Studio/Vault  |
|  dist/Antigravity Enhanced.exe    |      Subida 512 MiB / Asesor VRAM      |  sidecars/daemon/main.mjs     |
+-----------------------------------+                                        +---------------+---------------+
                                                                                             |
                                                                            CDP pasivo (Target.setDiscoverTargets)
                                                                            Cero parches en app.asar
                                                                                             v
                                                                             +-------------------------------+
                                                                             |  Ventana Electron Antigravity |
                                                                             |  • 16 Temas y Vidrio Esmeril. |
                                                                             |  • Fondo bajo barra de menú   |
                                                                             |  • Swarm UI y Quick Panel     |
                                                                             +-------------------------------+
```

---

## Estructura del proyecto y demo

```text
Antigravity-Enhanced/
├── install.ps1 / install.cmd        # Instalador Windows de 1 clic (PowerShell 5.1 + doble clic)
├── uninstall.ps1 / uninstall.cmd    # Desinstalador reversible de 1 clic (restaura .lnk originales)
├── INSTALL_AGENT.md                 # Manual determinista para Agentes de IA de Antigravity
├── CHANGELOG.md                     # Historial completo de versiones
├── LICENSE                          # Licencia GNU GPL v3.0
├── assets/
│   ├── antigravity-enhanced-logo.svg # Logotipo prismático A + Enhanced sin marco
│   └── logo.svg                     # Icono emblema
├── cli/
│   ├── install-plugin.mjs           # CLI no interactivo --agent --json --dry-run
│   ├── desktop-app.mjs              # Compilador C# WebView2 y creador de accesos directos
│   ├── autostart.mjs                # Gestor reversible de inicio automático y respaldo .lnk
│   ├── studio.mjs / inject.mjs / remove.mjs
├── docs/
│   ├── README.vi.md                 # Documentación en vietnamita
│   ├── README.zh.md                 # Documentación en chino simplificado
│   ├── README.es.md                 # Documentación en español (archivo actual)
│   ├── README.fr.md                 # Documentación en francés
│   ├── README.hi.md                 # Documentación en hindi
│   └── media/                       # Recursos multimedia de demostración (8 PNG + MP4 + GIF + README)
│       ├── README.md                # Índice y especificaciones de medios demo
│       ├── antigravity-enhanced-promo.mp4     # Video promocional 28s 1920×1080 @ 60fps H.264 + AAC estéreo
│       ├── promo-preview.gif                  # Vista previa animada 10.5s Antes → Después
│       ├── antigravity-workspace-midnight.png # Antigravity Midnight Glass + Swarm Side Panel esmerilado
│       ├── antigravity-workspace-sakura.png   # Antigravity Sakura Glass + Quick Panel M3 en vivo
│       ├── antigravity-customizations-fade.png # Crimson Customizations desvanecimiento progresivo
│       ├── studio-presets-dark.png            # Config Studio galería de 16 temas en modo oscuro
│       ├── studio-sakura-crimson.png          # Config Studio armonización Dynamic Color Sakura/Crimson
│       ├── studio-light-mode.png              # Config Studio modo claro Material 3 y DWM
│       ├── studio-wallpaper-upload.png        # Carga local 512 MiB y Asesor de recursos
│       └── quick-panel-showcase.png           # Detalle del Quick Panel M3 translúcido
├── sidecars/daemon/                 # Demonio HTTP/SSE y monitor CDP pasivo
├── skills/atelier/SKILL.md          # Metadatos de habilidad para el Agente de Antigravity
├── src/
│   ├── autostart/                   # Motor de lanzador dual y respaldo de accesos directos
│   ├── cdp/                         # Transporte CDP e inyector instantáneo para Swarm UI
│   ├── config/                      # Validación de esquemas, almacenamiento y rutas
│   ├── desktop/                     # Compilador C# WebView2 y generador ICO puro en JS
│   ├── runtime/                     # Quick Panel, recorte de fondo y renderizador WebGL
│   ├── server/                      # API 127.0.0.1, streaming 512 MiB y Range 206
│   ├── themes/                      # 16 temas WCAG AA, compilador CSS y logos SVG de modelos
│   └── wallpaper/                   # Autodescubrimiento, Vault, Asesor, Eco MP4, scene.pkg v5
├── studio/                          # Interfaz Config Studio Material 3 Expressive (6 idiomas)
└── test/                            # Suite de pruebas nativa node:test (npm test)
```

---

## Desinstalación y solución de problemas

### Desinstalación reversible en 1 clic

Haz doble clic en **[`uninstall.cmd`](../uninstall.cmd)** o ejecuta en PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
# Opcional: elimina también temas guardados, fondos subidos y %LOCALAPPDATA%\AntigravityEnhanced:
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1 -PurgeData
```

El desinstalador retira los estilos inyectados vía CDP, detiene el demonio y la aplicación de escritorio, elimina accesos directos/plugin y restaura **exactamente tus accesos directos `.lnk` originales de Antigravity**.

### Solución de problemas

| Síntoma | Causa y solución |
| --- | --- |
| **El tema no apareció al instante tras instalar** | Antigravity ya estaba abierto sin depuración remota activa. Ciérralo y ábrelo **una sola vez** desde su acceso directo de Escritorio o Menú Inicio para que el lanzador dual conecte CDP. |
| **La App de escritorio no se abrió al instalar con el Agente** | Las consolas no interactivas (`NON_INTERACTIVE_DESKTOP`) no pueden mostrar ventanas GUI directamente. Haz doble clic en **`dist/Antigravity Enhanced.exe`** o en el acceso directo del Escritorio. |
| **Un fondo 4K / MKV / MOV consume bastante GPU** | Abre **Wallpaper Engine** en Config Studio, pulsa **Convert to Eco Video** en la tarjeta marcada (`eco-720p24` o `balanced-1080p30`) y mantén activo **Eco Mode** para pausar al minimizar. |
| **Tu biblioteca de Wallpaper Engine está en una carpeta personalizada** | Pulsa **Rescan Steam** en Config Studio o añade la ruta manualmente en el panel de Wallpaper Engine. |
| **Comprobar estado y diagnósticos** | Verifica que `http://127.0.0.1:19420/api/health` devuelva `"ok": true`, ejecuta `npm run autostart:status` o corre `npm test` en la carpeta de instalación. |

---

<p align="center">
  Publicado bajo la licencia <a href="../LICENSE">GNU General Public License v3.0</a> · Consulta el historial completo en <a href="../CHANGELOG.md">CHANGELOG.md</a>
</p>
