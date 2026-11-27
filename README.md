<p align="center">
  <img src="./assets/antigravity-enhanced-logo.svg" alt="Antigravity Enhanced" width="280" />
</p>

<h1 align="center">Antigravity Enhanced</h1>

<p align="center">
  <strong>Zero-ASAR</strong> frosted-glass UI customization, Steam Wallpaper Engine connector, enhanced Model Selector &amp; Swarm UI, and silent instant Windows auto-start for <strong>Antigravity</strong>.
</p>

<p align="center">
  <a href="#english">English</a> · <a href="#tiếng-việt">Tiếng Việt</a>
</p>

<p align="center">
  <img alt="Zero-ASAR" src="https://img.shields.io/badge/Zero--ASAR-100%25%20Safe-34A853?style=flat-square" />
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/Dependencies-0%20npm%20packages-4285F4?style=flat-square" />
  <img alt="Node.js 22+" src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-FBBC04?style=flat-square" />
  <img alt="MIT License" src="https://img.shields.io/badge/License-MIT-EA4335?style=flat-square" />
</p>

---

## English

**Antigravity Enhanced** transforms **Antigravity** into a cohesive frosted-glass workspace without ever modifying `app.asar`, host databases, or `~/.gemini/config/config.json`. Built strictly on **Node.js 22+ built-ins (0 external npm packages)** and safe DOM APIs (0 `innerHTML` sinks).

### Highlights

1. **Full-App Frosted Glass & 6 Curated Theme Presets (`src/themes/`)**
   - **Dark:** `Midnight Glass`, `Obsidian Slate`, `Tokyo Night`
   - **Light:** `Frosted Daylight`, `Warm Paper`, `Nord Snow`
   - Unified seamless glass across the **Sidebar**, **Titlebar**, **Composer**, **Chat Bubbles**, **Overview Panel**, **Side Panel** (with browser-hole cutouts preserved for live browser tabs), and **Home Environment Selector** docked seamlessly to the composer.
   - Customizable accent color, Sans/Mono fonts, blur radius, surface opacity, chat max width, and hot-reloaded **Custom CSS**.
2. **Enhanced Model Selector, 4-Color Reasoning Slider & Official Account Quota**
   - Single-layer frosted Model Selector with authentic provider brand SVG logos (**Gemini, Claude, OpenAI/GPT, DeepSeek, Qwen, Llama, Grok, Mistral**).
   - **Inline downward `Orchestrator` drawer** and **animated 4-color Antigravity gradient Reasoning Effort Slider** (`Low` → `Medium` → `High` → `Extra High`) replacing clunky side flyout submenus.
   - **Real official account quota sync** (`5h limit` & `Weekly limit` `% left` + reset timer for both **Gemini** and **Claude · GPT** with permanent provider tab logos).
   - Bare animated 4-color **Context Ring** next to animated 4-color **`Turbo`**, clicking opens a frosted **Google Sans Flex Context Window Popover** with multi-segment token bar and `Session & speed` breakdown.
3. **Frosted Swarm UI with Orbiting 4-Color Active Borders**
   - Automatically styles the `Swarm` sidecar iframe with translucent frosted glass, crisp white typography, hidden scrollbars, flush `0px` edges, and **orbiting 4-color Antigravity prismatic borders** highlighting active/running tasks and working agents.
4. **Steam Wallpaper Engine Connector (`src/wallpaper/`)**
   - Scans `libraryfolders.vdf` across all drives (`431960` Workshop, `defaultprojects`, `myprojects`, custom folders), supports Steam Workshop URL/ID lookup & live folder watching.
   - Native exact playback for **`video`** (`.mp4`/`.webm` up to 512 MB + embedded MP4 `.tex`), **`web`** (`<iframe>`), **`scene-spritesheet`** (`TEXS` / `gifscene.pkg` pixel-accurate `<canvas>`), multi-layer **`scene.pkg`** compositing, plus **Capture Exact (WE)** using `wallpaper64.exe -playInWindow` + `ffmpeg` to record pixel-exact scene loops.
   - Zero-flicker Frame-0 boot cache (`localStorage`), RAM hot-cache (`<= 20 MiB`), and decode-gated smooth crossfade.
5. **Instant Silent Windows Auto-Start (`src/autostart/`)**
   - Event-driven `fs.watch` on `DevToolsActivePort` + `60ms` burst attach + zero-churn reconcile + single-instance daemon lock.
   - Silent `HKCU\Run` background launcher + reversible dual-launcher Antigravity shortcuts (`Desktop`, `Start Menu`, `Taskbar`) with automatic original-shortcut backup and 1-click restore.

### Quick Start

Requires **Node.js >= 22.0.0** (zero `npm install` needed!).

```bash
git clone https://github.com/HaydernCenterpoint/Antigravity-Enhanced.git
cd Antigravity-Enhanced

# Launch Config Studio & background daemon (http://127.0.0.1:19420)
npm run studio -- --open

# Enable silent Windows auto-start & dual-launcher shortcuts (1-click reversible)
npm run autostart:install

# Check status or uninstall cleanly anytime
npm run autostart:status
npm run autostart:uninstall

# Run full test suite
npm test
```

Press `Ctrl+Shift+Alt+T` or click the bottom-right prismatic spark button inside Antigravity to open the **In-App Quick Panel**.

---

## Tiếng Việt

**Antigravity Enhanced** tùy biến toàn bộ giao diện **Antigravity** theo phong cách kính mờ (frosted glass) chuẩn **Zero-ASAR** — tuyệt đối không sửa `app.asar`, không đụng cơ sở dữ liệu gốc, **0 thư viện npm bên ngoài** (chỉ dùng Node.js 22+ built-ins) và **0 `innerHTML`**.

### Tính năng nổi bật

1. **Kính mờ toàn diện & 6 Bộ Preset (Sáng / Tối)**
   - **Dark:** `Midnight Glass`, `Obsidian Slate`, `Tokyo Night` · **Light:** `Frosted Daylight`, `Warm Paper`, `Nord Snow`.
   - Phủ kính mờ đồng bộ liền mạch cho **Sidebar**, **Titlebar**, **Khung chat**, **Bong bóng tin nhắn**, **Overview**, **Side Panel** (giữ nguyên lỗ trình duyệt khi mở tab Browser), thanh chọn môi trường ghép liền mép khung chat và chữ/icon trắng sáng dễ đọc trên mọi hình nền.
2. **Menu chọn Model nâng cấp, Thanh kéo suy luận 4 sắc & Quota tài khoản thật**
   - Giao diện 1 lớp kính mờ duy nhất kèm **logo SVG chuẩn từng hãng** (Gemini, Claude, OpenAI/GPT, DeepSeek, Qwen, Llama, Grok, Mistral).
   - **`Orchestrator` mở xổ xuống mượt bên dưới** + **thanh kéo mức suy luận animation 4 sắc màu chữ A** (`Low` → `Medium` → `High` → `Extra High`).
   - **Đồng bộ Quota thật của tài khoản** (`5h limit` & `Weekly limit` còn lại + thời gian reset cho cả nhóm **Gemini** và **Claude · GPT**).
   - Vòng **Context 4 sắc** đặt ngay cạnh chữ **`Turbo`** đa sắc động; nhấn để mở **Context Window Popover** kính mờ dùng font Google (`Google Sans Flex`) chia thanh màu trực quan.
3. **Giao diện Swarm UI kính mờ kèm viền động 4 sắc**
   - Tự động áp kính mờ, chữ trắng, khít sát `0px` mép màn hình, ẩn thanh cuộn cho bảng **Swarm** và nổi bật các khung task/agent đang chạy bằng **viền 4 sắc xoay liên tục theo màu logo Antigravity**.
4. **Kết nối Steam Wallpaper Engine mượt & chuẩn gốc**
   - Tự quét `libraryfolders.vdf` trên mọi ổ đĩa (`431960` Workshop, `defaultprojects`, `myprojects`), hỗ trợ dán link/ID Workshop và phát chính xác `video`, `web`, `TEXS`/`gifscene.pkg` spritesheet, ghép đa lớp `scene.pkg` và **Capture Exact (WE)** ghi vòng lặp chuẩn từng pixel từ `wallpaper64.exe`.
5. **Tự động chạy ngầm tức thì mỗi khi mở Antigravity trên Windows**
   - Nghe sự kiện `fs.watch` trực tiếp trên `DevToolsActivePort` + burst `60 ms` + khóa đơn tiến trình (`atelier.lock`) + bộ khởi chạy kép cho shortcut Desktop / Start Menu / Taskbar (có sao lưu shortcut gốc và hoàn tác 1-click).

### Cài đặt & chạy nhanh

Chỉ cần **Node.js >= 22.0.0** (không cần `npm install`):

```bash
git clone https://github.com/HaydernCenterpoint/Antigravity-Enhanced.git
cd Antigravity-Enhanced

# Mở Config Studio & daemon tại http://127.0.0.1:19420
npm run studio -- --open

# Bật tự động chạy ngầm mỗi khi mở Antigravity (Windows, hoàn tác 1-click)
npm run autostart:install

# Kiểm tra trạng thái / tắt & khôi phục shortcut gốc
npm run autostart:status
npm run autostart:uninstall

# Chạy toàn bộ bộ kiểm thử
npm test
```

Nhấn `Ctrl+Shift+Alt+T` hoặc nút ngôi sao 4 sắc góc dưới bên phải trong Antigravity để mở **Quick Panel**.
