<p align="center">
  <img src="./assets/antigravity-enhanced-logo.svg" alt="Antigravity Enhanced" width="280" />
</p>

<h1 align="center">Antigravity Enhanced</h1>

<p align="center">
  <strong>Zero-ASAR</strong> frosted-glass UI customization, Native Windows WebView2 Desktop Studio, hardware-aware Eco Wallpaper Engine connector, enhanced Model Selector &amp; Swarm UI, and silent instant Windows auto-start for <strong>Antigravity</strong>.
</p>

<p align="center">
  <a href="#english">English</a> · <a href="#tiếng-việt">Tiếng Việt</a> · <a href="./CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <img alt="Zero-ASAR" src="https://img.shields.io/badge/Zero--ASAR-100%25%20Safe-34A853?style=flat-square" />
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/Dependencies-0%20npm%20packages-4285F4?style=flat-square" />
  <img alt="Node.js 22+" src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-FBBC04?style=flat-square" />
  <img alt="MIT License" src="https://img.shields.io/badge/License-MIT-EA4335?style=flat-square" />
</p>

---

## English

**Antigravity Enhanced** transforms **Antigravity** into a cohesive, resource-conscious frosted-glass workspace without ever modifying `app.asar`, host databases, or `~/.gemini/config/config.json`. Built strictly on **Node.js 22+ built-ins (0 external npm packages)** and safe DOM APIs (`0` `innerHTML` sinks).

### Highlights

1. **Full-App Frosted Glass, 6 Curated Presets & Complete Surface Coverage (`src/themes/`)**
   - **Dark:** `Midnight Glass`, `Obsidian Slate`, `Tokyo Night`
   - **Light:** `Frosted Daylight`, `Warm Paper`, `Nord Snow`
   - Unified frosted glass across the **Sidebar** (translucent active conversation row, prominent white project folder headers, animated 4-color 4-dot working spinner), **Titlebar**, **Composer**, **Chat Bubbles**, **Overview Panel**, **Side Panel** (preserving live browser-hole cutouts and GPU-isolated lag-free `xterm` terminals), **Automations** & **Customizations** views, **hover tooltips / info cards**, and the docked **Home Environment Selector**.
   - Customizable accent color, Sans/Mono fonts, blur radius, surface opacity, chat max width, and hot-reloaded **Custom CSS**.
2. **Native Windows WebView2 Desktop Studio (`src/desktop/`, `studio/`)**
   - Distraction-free 2-pane **Left Sidebar Workstation** (`236px` obsidian navigation rail, `Alt+1..4` shortcuts, `EN/VI` toggle, live `GET /api/perf` telemetry, quiet `CDP` status).
   - Zero-dependency compiled C# **WebView2** desktop app (`npm run app` / `launch-studio-app.vbs`) with dark Windows 11 DWM titlebar, multi-size prismatic `.ico` icon, single-instance focus, and optional Desktop / Start Menu shortcuts (`--shortcut`).
   - Crisp white rotating **Settings Gear FAB** (`⚙`) inside Antigravity opens a consistent fixed-height **In-App Quick Panel** (`Theme`, `Wallpaper`, `Bar` tabs) with `0px` clipping.
3. **Enhanced Model Selector, Max-Effort 4-Color Gradient & Live Account Quota**
   - Single-layer frosted Model Selector with authentic provider brand SVG logos (**Gemini, Claude, OpenAI/GPT, DeepSeek, Qwen, Llama, Grok, Mistral**).
   - **Inline downward `Orchestrator` drawer** and **Reasoning Effort Slider** (`Low` → `Medium` → `High` → `Extra High`) applying the **animated 4-color Antigravity gradient only when a model is at its highest effort tier** — both inside the slider and on the collapsed composer trigger pill.
   - **Real official account quota sync** (`5h limit` & `Weekly limit` `% left` + reset timer for **Gemini** and **Claude · GPT**) while keeping the native `View Usage` row cleanly hidden.
   - Crisp **white Context Ring** beside a crisp **red `Turbo`** indicator; clicking opens a frosted **Context Window Popover** with token distribution breakdown.
4. **Frosted Swarm UI with Orbiting 4-Color Active Borders**
   - Automatically styles the `Swarm` sidecar iframe with translucent frosted glass, crisp white typography, hidden scrollbars, flush `0px` edges, and **orbiting 4-color Antigravity prismatic borders** highlighting active tasks and working agents.
5. **Hardware-Aware Eco Wallpaper Engine Connector (`src/wallpaper/`)**
   - Scans `libraryfolders.vdf` across all drives (`431960` Workshop, `defaultprojects`, `myprojects`, custom folders), supports Steam Workshop URL/ID lookup, live folder watching, **v5 multi-layer + MDL-puppet `scene.pkg` compositing**, `TEXS`/`gifscene.pkg` spritesheets, and **Capture Exact (WE)** (`wallpaper64.exe -playInWindow` + `ffmpeg`).
   - **System Profile & Resource Risk Advisor (`GET /api/advisor`)**: detects CPU, RAM, GPU + 64-bit VRAM, and display resolution/Hz to flag oversized resolutions, heavy bitrates, RGBA spritesheet VRAM, and high-FPS decode risks across 10 bilingual checks.
   - **Universal Non-Destructive Eco Video Converter (`POST /api/wallpapers/:id/convert-video`)**: converts heavy videos, spritesheet tile grids, animated GIF/WebP, or WE scenes into hardware-decoded H.264 MP4 (`eco-720p24` / `balanced-1080p30` / `high-1440p30`, audio stripped `-an`, `+faststart`) with lossless 1-click **Revert**.
   - **Eco Loading & Zero-Leak Lifecycle**: HTTP `206 Partial Content` Range streaming, immutable `ETag`/`304`, lazy 480px JPEG thumbnails (`?thumb=1`), `ecoMode` hidden-window GPU/animation pause (`0%` GPU cost when minimized), strict `<video>` VRAM teardown, Frame-0 boot cache, and adaptive `15s` steady-state CDP backoff.
6. **Instant Silent Windows Auto-Start (`src/autostart/`)**
   - Event-driven `fs.watch` on `DevToolsActivePort` + `60ms` fast-attach burst + zero-churn reconcile + single-instance daemon lock.
   - Silent `HKCU\Run` background launcher + reversible dual-launcher Antigravity shortcuts (`Desktop`, `Start Menu`, `Taskbar`) with automatic original-shortcut backup and 1-click restore.

### Quick Start

Requires **Node.js >= 22.0.0** (zero `npm install` needed!).

```bash
git clone https://github.com/HaydernCenterpoint/Antigravity-Enhanced.git
cd Antigravity-Enhanced

# Launch the Native Windows WebView2 Desktop Studio (auto-starts daemon on :19420)
npm run app

# Or open Config Studio in your browser (http://127.0.0.1:19420)
npm run studio -- --open

# Create Desktop & Start Menu shortcuts or check native desktop app status
node cli/desktop-app.mjs --shortcut
node cli/desktop-app.mjs --status

# Enable silent Windows auto-start & dual-launcher shortcuts (1-click reversible)
npm run autostart:install
npm run autostart:status
npm run autostart:uninstall

# Run full test suite
npm test
```

Press `Ctrl+Shift+Alt+T` or click the bottom-right white Settings Gear (`⚙`) button inside Antigravity to open the **In-App Quick Panel**.

---

## Tiếng Việt

**Antigravity Enhanced** tùy biến toàn bộ giao diện **Antigravity** theo phong cách kính mờ (frosted glass) chuẩn **Zero-ASAR** — tối ưu tài nguyên, tuyệt đối không sửa `app.asar`, không đụng cơ sở dữ liệu gốc, **0 thư viện npm bên ngoài** (chỉ dùng Node.js 22+ built-ins) và **0 `innerHTML`**.

### Tính năng nổi bật

1. **Kính mờ toàn diện & 6 Bộ Preset (Sáng / Tối)**
   - **Dark:** `Midnight Glass`, `Obsidian Slate`, `Tokyo Night` · **Light:** `Frosted Daylight`, `Warm Paper`, `Nord Snow`.
   - Phủ kính mờ đồng bộ cho **Sidebar** (hội thoại đang chọn kính mờ, tiêu đề thư mục Project nổi bật chữ trắng rõ nét, spinner 4 chấm Working xoay 4 màu Antigravity), **Titlebar**, **Khung chat**, **Bong bóng tin nhắn**, **Overview**, **Side Panel** (giữ nguyên lỗ trình duyệt khi mở tab Browser và cô lập GPU cho Terminal `xterm` không lag), trang **Automations** & **Customizations**, **tooltip / thẻ thông tin khi di chuột**, và thanh chọn môi trường ghép liền mép khung chat.
2. **Ứng dụng Desktop Native Windows WebView2 (`src/desktop/`, `studio/`)**
   - Giao diện **Desktop Studio 2 cột có Sidebar bên trái** (`236px`, phím tắt `Alt+1..4`, chuyển đổi `EN/VI`, thanh thông số hiệu năng trực tiếp `GET /api/perf`, gọn sạch không thừa nhãn).
   - Chạy độc lập như app Windows native bằng **WebView2** (`npm run app` / `launch-studio-app.vbs`, thanh tiêu đề tối đồng bộ, biểu tượng `.ico` đa kích thước, hỗ trợ tạo shortcut Desktop/Start Menu qua `--shortcut`).
   - Nút bánh răng **Cài đặt màu trắng** (`⚙`) góc dưới bên phải trong Antigravity mở **Quick Panel** chiều cao cố định đồng nhất trên cả 3 tab (`Giao diện`, `Hình nền`, `Thanh`).
3. **Menu chọn Model nâng cấp, Hiệu ứng 4 sắc mức suy luận tối đa & Quota thật**
   - Giao diện 1 lớp kính mờ kèm **logo SVG chuẩn từng hãng** (Gemini, Claude, OpenAI/GPT, DeepSeek, Qwen, Llama, Grok, Mistral).
   - **`Orchestrator` mở xổ xuống mượt bên dưới** + **thanh kéo mức suy luận**: chỉ hiển thị **chữ chuyển sắc 4 màu động ở mức suy luận cao nhất của từng model** (cả bên trong thanh kéo lẫn ngoài thanh chọn model khi thu gọn).
   - **Đồng bộ Quota thật của tài khoản** (`5h limit` & `Weekly limit` còn lại + thời gian reset cho nhóm **Gemini** và **Claude · GPT**) đồng thời ẩn gọn dòng `View Usage` gốc.
   - Vòng **Context màu trắng sắc nét** bên cạnh chữ **`Turbo` màu đỏ nổi bật**; nhấn để mở **Context Window Popover** kính mờ xem chi tiết token.
4. **Giao diện Swarm UI kính mờ kèm viền động 4 sắc**
   - Tự động áp kính mờ, chữ trắng, khít sát `0px` mép màn hình, ẩn thanh cuộn cho bảng **Swarm** và nổi bật các khung task/agent đang chạy bằng **viền 4 sắc xoay liên tục theo màu logo Antigravity**.
5. **Kết nối Steam Wallpaper Engine thông minh & Tiết kiệm tài nguyên (Eco Mode)**
   - Tự quét `libraryfolders.vdf` trên mọi ổ đĩa (`431960` Workshop, `defaultprojects`, `myprojects`), hỗ trợ dán link/ID Workshop, ghép đa lớp **v5 + MDL-puppet `scene.pkg`**, `TEXS`/`gifscene.pkg` spritesheet và **Capture Exact (WE)** từ `wallpaper64.exe`.
   - **Bộ phân tích cấu hình & cảnh báo tài nguyên (`GET /api/advisor`)**: tự nhận diện CPU, RAM, GPU + VRAM 64-bit và màn hình để cảnh báo từng nguy cơ (độ phân giải vượt màn hình, bitrate cao, VRAM spritesheet, 60fps + blur) bằng song ngữ EN/VI.
   - **Chuyển đổi về Video Eco 1 chạm không phá hủy (`POST /api/wallpapers/:id/convert-video`)**: nén video nặng, chuyển spritesheet / ảnh động / scene WE thành video H.264 MP4 siêu nhẹ (`720p24` / `1080p30` / `1440p30`, tách audio thừa `-an`) kèm nút **Khôi phục gốc** 1 chạm.
   - **Tải siêu nhẹ & Tối ưu GPU/VRAM**: streaming HTTP `206 Partial Content`, cache `ETag`/`304`, thumbnail 480px lười tải (`?thumb=1`), **Eco Mode** tự tạm dừng video & toàn bộ animation CSS khi ẩn/thu nhỏ Antigravity, giải phóng VRAM triệt để khi đổi hình nền, và giãn nhịp CDP ổn định `15s`.
6. **Tự động chạy ngầm tức thì mỗi khi mở Antigravity trên Windows**
   - Nghe sự kiện `fs.watch` trực tiếp trên `DevToolsActivePort` + burst `60ms` + khóa đơn tiến trình (`atelier.lock`) + bộ khởi chạy kép cho shortcut Desktop / Start Menu / Taskbar (sao lưu shortcut gốc và hoàn tác 1-click).

### Cài đặt & chạy nhanh

Chỉ cần **Node.js >= 22.0.0** (không cần `npm install`):

```bash
git clone https://github.com/HaydernCenterpoint/Antigravity-Enhanced.git
cd Antigravity-Enhanced

# Mở ứng dụng Desktop Native Windows WebView2 (tự khởi động daemon tại :19420)
npm run app

# Hoặc mở Config Studio trên trình duyệt (http://127.0.0.1:19420)
npm run studio -- --open

# Tạo shortcut Desktop/Start Menu hoặc kiểm tra trạng thái Desktop App
node cli/desktop-app.mjs --shortcut
node cli/desktop-app.mjs --status

# Bật tự động chạy ngầm mỗi khi mở Antigravity (Windows, hoàn tác 1-click)
npm run autostart:install
npm run autostart:status
npm run autostart:uninstall

# Chạy toàn bộ bộ kiểm thử
npm test
```

Nhấn `Ctrl+Shift+Alt+T` hoặc nút bánh răng cài đặt màu trắng (`⚙`) góc dưới bên phải trong Antigravity để mở **Quick Panel**.

---

Xem chi tiết lịch sử thay đổi tại [CHANGELOG.md](./CHANGELOG.md).
