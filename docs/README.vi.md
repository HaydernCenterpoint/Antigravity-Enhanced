<p align="center">
  <a href="../README.md">English</a> ·
  <strong>Tiếng Việt</strong> ·
  <a href="README.zh.md">简体中文</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.hi.md">हिन्दी</a>
</p>

<p align="center">
  <img src="../assets/antigravity-enhanced-logo.svg" alt="Antigravity Enhanced" width="260" />
</p>

<h1 align="center">Antigravity Enhanced</h1>

<p align="center">
  Đọc và cài trực tiếp hình nền từ kho <strong>Wallpaper Engine</strong> của bạn, kèm kính mờ và 16 chủ đề cho <strong>Antigravity</strong> — không chỉnh sửa file cài đặt gốc.
</p>

<p align="center">
  <img alt="Wallpaper Engine" src="https://img.shields.io/badge/Wallpaper%20Engine-%C4%90%E1%BB%8Dc%20%26%20C%C3%A0i%201%20ch%E1%BA%A1m-4285F4?style=flat-square" />
  <img alt="Zero-ASAR" src="https://img.shields.io/badge/Zero--ASAR-100%25%20An%20to%C3%A0n-34A853?style=flat-square" />
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/Ph%E1%BB%A5%20thu%E1%BB%99c-0%20g%C3%B3i%20npm-4285F4?style=flat-square" />
  <img alt="16 Theme Presets" src="https://img.shields.io/badge/Ch%E1%BB%A7%20%C4%91%E1%BB%81-16%20Preset-EA4335?style=flat-square" />
  <img alt="6 Languages" src="https://img.shields.io/badge/Ng%C3%B4n%20ng%E1%BB%AF-6%20UI%20%26%20T%C3%A0i%20li%E1%BB%87u-FBBC04?style=flat-square" />
  <a href="../LICENSE"><img alt="GPL-3.0 License" src="https://img.shields.io/badge/Gi%E1%BA%A5y%20ph%C3%A9p-GPL--3.0-34A853?style=flat-square" /></a>
</p>

<p align="center">
  <a href="#wallpaper-engine--đọc--cài-trực-tiếp-từ-thư-viện-của-bạn">Wallpaper Engine</a> ·
  <a href="#ảnh-chụp-thực-tế-trên-antigravity">Ảnh thực tế</a> ·
  <a href="#cài-đặt-nhanh">Cài đặt nhanh</a> ·
  <a href="#bảng-tính-năng-nổi-bật">Tính năng</a> ·
  <a href="#bộ-sưu-tập-16-preset-thiết-kế">16 Preset</a> ·
  <a href="#tải-tệp-từ-máy--kính-mờ-desktop">Tải từ máy</a> ·
  <a href="#gỡ-cài-đặt--xử-lý-sự-cố">Gỡ cài đặt</a>
</p>

---

## Wallpaper Engine — Đọc & Cài trực tiếp từ thư viện của bạn

Bạn đang dùng **Wallpaper Engine** trên Steam (hoặc bản độc lập)? Antigravity Enhanced tự động đọc toàn bộ kho hình nền có sẵn trên máy bạn, hiển thị ảnh xem trước trực quan và cho phép cài áp dụng thẳng vào Antigravity chỉ với **1 cú bấm**.

<p align="center">
  <a href="media/studio-wallpaper-engine.png">
    <img src="media/studio-wallpaper-engine.png" alt="Config Studio — Thư viện Steam Wallpaper Engine (AppID 431960) tự động phát hiện" width="100%" />
  </a>
  <br />
  <strong>Thư viện Steam Wallpaper Engine (AppID 431960) — Tự động quét trong Config Studio</strong><br />
  <sub>Xem trước toàn bộ hình nền từ Steam Workshop &amp; thư mục tùy chọn của bạn, lọc theo <code>Video</code> / <code>Web</code> / <code>Scene</code> / <code>Installed</code>, nhận biết hình nền đang chạy <code>On Desktop</code>, hoặc dán thẳng link/ID Workshop rồi bấm <strong>Install &amp; Use</strong>.</sub>
</p>

- **Tự động quét không cần cấu hình (`<50ms`):** Tự đọc Windows Registry, mọi ổ đĩa (`C:\`–`Z:\`), `libraryfolders.vdf` của Steam, bản cài độc lập, tiến trình `wallpaper64.exe`/`wallpaper32.exe` đang chạy và tệp `config.json` (gồm cả hình nền desktop đang bật và danh sách phát).
- **Cài 1 chạm đầy đủ Video, Scene &amp; Web:**
  - **Video:** Phát mượt chuẩn HTTP Range 206, hỗ trợ chuyển 1 chạm sang **Eco Video** (`720p24` / `1080p30` / `1440p30`) và **Khôi phục gốc** không mất dữ liệu.
  - **Scene (`scene.pkg`):** Tự động trích xuất ảnh/spritesheet độ phân giải cao, kèm nút 1 chạm **Capture scene as Eco video** quay trực tiếp từ Wallpaper Engine.
  - **Web:** Nhập mượt các hình nền web tương tác vào Vault cục bộ.
- **Đổi hình nền ngay trong Antigravity:** Mở **Quick Panel** (`Ctrl+Shift+Alt+T` hoặc nút bánh răng `⚙` góc dưới phải) → tab **Wallpaper** để chuyển nhanh giữa các hình nền Wallpaper Engine đã cài, chỉnh Opacity / Blur / Dim Scrim trực tiếp, hoặc bật **Hình nền Desktop (Làm mờ)**.
- **Bảo vệ hiệu năng thông minh:** **Cố vấn tài nguyên** tự đo CPU, RAM và GPU VRAM, cảnh báo các tệp 4K/MKV nặng và tự động tạm dừng phát khi thu nhỏ Antigravity (**Eco Mode**).

---

## Ảnh chụp thực tế trên Antigravity

Toàn bộ ảnh dưới đây đều được chụp **trực tiếp từ cửa sổ Antigravity thật** chạy **Antigravity Enhanced** cùng các hình nền thật từ Steam **Wallpaper Engine**.

<p align="center">
  <a href="media/antigravity-workspace-midnight.png">
    <img src="media/antigravity-workspace-midnight.png" alt="Giao diện Antigravity thực tế — Midnight Glass + Ado Music Wallpaper" width="100%" />
  </a>
  <br />
  <strong>Midnight Glass + Ado Music Wallpaper (Wallpaper Engine)</strong><br />
  <sub>Cửa sổ Antigravity thật với thanh bên kính mờ, khung nhập Gemini nổi, nút bánh răng <code>⚙</code> trắng gọn gàng và hình nền khớp chuẩn ngay dưới thanh menu đen <code>#111114</code>.</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="media/antigravity-workspace-sakura.png">
        <img src="media/antigravity-workspace-sakura.png" alt="Antigravity thực tế — Sakura + Frieren Pagoda of Flowers 4K + Quick Panel Theme" width="100%" />
      </a>
      <br />
      <strong>Sakura + Frieren: Pagoda of Flowers [4K] + Quick Panel</strong><br />
      <sub>Kính mờ ánh hồng cùng bảng điều khiển nhanh Material 3 đang mở ở tab <strong>Theme</strong> (<code>Sakura ✓</code>, cuộn chọn 16 preset, thanh trượt Glass Blur, Custom CSS, <code>Open Setting ↗</code>).</sub>
    </td>
    <td width="50%" valign="top">
      <a href="media/quick-panel-showcase.png">
        <img src="media/quick-panel-showcase.png" alt="Antigravity thực tế — Tokyo Night + video your name + Quick Panel Wallpaper" width="100%" />
      </a>
      <br />
      <strong>Tokyo Night + <code>your name</code> (Video động) + Đổi hình nền nhanh</strong><br />
      <sub>Video từ Wallpaper Engine đang phát trực tiếp sau lớp kính mờ với Quick Panel mở ở tab <strong>Wallpaper</strong> (nhãn <code>Playing</code>, chọn nhanh kho hình nền đã cài, thanh chỉnh Opacity / Blur / Dim Scrim).</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="media/antigravity-workspace-cyberpunk.png">
        <img src="media/antigravity-workspace-cyberpunk.png" alt="Antigravity thực tế — Cyberpunk + Cyberpunk Edgerunners 2K" width="100%" />
      </a>
      <br />
      <strong>Cyberpunk + Cyberpunk Edgerunners [2K]</strong><br />
      <sub>Thanh bên kính mờ tối tương phản cao kết hợp hình nền scene Steam Workshop và khung soạn thảo nổi sắc nét.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="media/antigravity-workspace-emerald.png">
        <img src="media/antigravity-workspace-emerald.png" alt="Antigravity thực tế — Emerald Forest + Alpine Village 21:9" width="100%" />
      </a>
      <br />
      <strong>Emerald Forest + Alpine Village 21:9</strong><br />
      <sub>Lớp kính xanh ngọc lục bảo hòa quyện mượt trên hình nền phong cảnh ban ngày mà vẫn giữ chữ thanh bên và ô nhập cực kỳ rõ nét.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="media/antigravity-customizations-fade.png">
        <img src="media/antigravity-customizations-fade.png" alt="Antigravity Customizations thực tế — Crimson + Elden Ring 4K hiệu ứng mờ dần thanh dính" width="100%" />
      </a>
      <br />
      <strong>Customizations — Crimson + Elden Ring [4K]</strong><br />
      <sub>Trang Marketplace / Customizations thật của Antigravity cuộn mượt dưới thanh tìm kiếm &amp; tab cố định với hiệu ứng mờ dần tiến bộ.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="media/studio-wallpaper-upload.png">
        <img src="media/studio-wallpaper-upload.png" alt="Config Studio — Kho hình nền đã cài, tải tệp cục bộ & Cố vấn tài nguyên" width="100%" />
      </a>
      <br />
      <strong>Kho Vault đã cài, Tải từ máy (512 MiB) &amp; Cố vấn tài nguyên</strong><br />
      <sub>Quản lý hình nền Wallpaper Engine đã cài, bấm <code>Use Desktop Wallpaper (Blurred)</code>, quay scene thành Eco video hoặc kéo thả ảnh/video từ máy.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="media/studio-presets-dark.png">
        <img src="media/studio-presets-dark.png" alt="Config Studio Chế độ Tối — Thư viện 16 Preset" width="100%" />
      </a>
      <br />
      <strong>Config Studio — Bộ sưu tập 16 Preset</strong><br />
      <sub>Ứng dụng Desktop không viền với bộ lọc <code>All (16) / Dark (12) / Light (4)</code>, trạng thái <code>CDP</code> trực tiếp và đổi 6 ngôn ngữ.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="media/studio-light-mode.png">
        <img src="media/studio-light-mode.png" alt="Config Studio Chế độ Sáng Material 3 & Sakura Dawn" width="100%" />
      </a>
      <br />
      <strong>Chế độ Sáng Material 3 &amp; Đồng bộ Windows 11 DWM</strong><br />
      <sub>Chuyển Sáng/Tối 1 chạm đồng bộ tự động thanh tiêu đề Windows 11 DWM cùng các preset sáng chuẩn WCAG AA như <code>Sakura Dawn</code>.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <strong><a href="media/antigravity-enhanced-promo.mp4">Xem video giới thiệu</a></strong>
  &nbsp;·&nbsp;
  <a href="media/README.md">Mở toàn bộ thư mục ảnh độ phân giải gốc</a>
</p>

---

## Cài đặt nhanh

Chọn một trong hai cách cài đặt tối giản — **không cần `npm install`**, **không chỉnh sửa `app.asar`**, và **hoàn tác 1 chạm**.

### Cách 1: Bộ cài 1 chạm cho Windows, macOS & Linux (Khuyên dùng)

**Windows (PowerShell — không cần cài sẵn Git):**

```powershell
irm https://raw.githubusercontent.com/HaydernCenterpoint/Antigravity-Enhanced/main/install.ps1 | iex
```

**macOS & Linux (Terminal bash / zsh — không cần cài sẵn Git):**

```bash
curl -fsSL https://raw.githubusercontent.com/HaydernCenterpoint/Antigravity-Enhanced/main/install.sh | bash
```

**Hoặc cài từ bản ZIP:** Tải kho mã nguồn từ [GitHub](https://github.com/HaydernCenterpoint/Antigravity-Enhanced), giải nén rồi nhấp đúp **[`install.cmd`](../install.cmd)** trên Windows hoặc chạy **`./install.sh`** trên macOS/Linux.

Trình cài đặt sẽ tự động xử lý trọn gói:
1. Kiểm tra **Node.js `>= 18`** (khuyên dùng `22+` LTS cho WebSocket/CDP tích hợp).
2. Cài đặt gọn gàng vào `%LOCALAPPDATA%\AntigravityEnhanced` (Windows), `~/Library/Application Support/AntigravityEnhanced` (macOS), hoặc `~/.local/share/antigravity-enhanced` (Linux).
3. Đóng gói ứng dụng Desktop độc lập (**`dist/Antigravity Enhanced.exe`** trên Windows WebView2, **`dist/Antigravity Enhanced.app`** trên macOS Cocoa WKWebView/Chromium, **`dist/antigravity-enhanced`** + `.desktop` trên Linux) và tạo lối tắt ứng dụng.
4. Tự động quét thư viện **Wallpaper Engine** trên Steam và ổ đĩa gắn ngoài (Windows Registry/ổ đĩa, macOS `/Volumes/*`, Linux Steam native/Flatpak/Snap).
5. Sao lưu lối tắt gốc và bật **Tự khởi động ngầm** (Windows `HKCU\Run` + `.lnk`, macOS `LaunchAgent` + `Antigravity (Enhanced).app` giữ nguyên chữ ký mã Apple, Linux `systemd --user`/XDG + `.desktop`).
6. Khởi chạy dịch vụ Config Studio (`http://127.0.0.1:19420`), tự áp dụng ngay vào cửa sổ Antigravity đang mở và mở Config Studio.

### Cách 2: Cài đặt tự động qua AI Agent trong Antigravity

Sao chép và dán câu lệnh sau thẳng vào **khung chat AI của Antigravity**:

> Hãy cài đặt Antigravity Enhanced từ `https://github.com/HaydernCenterpoint/Antigravity-Enhanced` theo đúng hướng dẫn trong `INSTALL_AGENT.md` (`node cli/install-plugin.mjs --agent --json`), kiểm tra `http://127.0.0.1:19420/api/health` cùng tệp `dist/Antigravity Enhanced.exe`, rồi trả về bản tóm tắt JSON.

Dành cho kịch bản tự động hóa hoặc chạy thử an toàn (không ghi đĩa), xem chi tiết tại **[`INSTALL_AGENT.md`](../INSTALL_AGENT.md)** hoặc chạy:

```bash
node cli/install-plugin.mjs --agent --json
# Chạy thử chỉ đọc, tuyệt đối không thay đổi tệp, shortcut hay tiến trình:
node cli/install-plugin.mjs --agent --json --dry-run
```

---

## Bảng tính năng nổi bật

| Nhóm tính năng | Chi tiết nổi bật |
| --- | --- |
| **Đọc &amp; Cài Wallpaper Engine 1 chạm** | Tự động quét Steam Workshop (`431960`) &amp; bản Wallpaper Engine độc lập qua Registry, ổ đĩa `C:`–`Z:`, `libraryfolders.vdf`, tiến trình đang chạy và `config.json`. Xem ảnh thumbnail và cài ngay **Video**, **Scene (`scene.pkg`)**, hoặc **Web** trong 1 cú bấm. |
| **Cố vấn tài nguyên &amp; Eco Video** | Tự phân hạng phần cứng (CPU/RAM/VRAM GPU), 10 quy tắc cảnh báo, quay scene thành Eco video và chuyển đổi **Eco Video** (`720p24` / `1080p30` / `1440p30`) kèm nút **Khôi phục gốc**, cộng thêm `ecoMode` tự dừng khi thu nhỏ. |
| **16 Preset Thiết kế** | 12 chủ đề Tối + 4 chủ đề Sáng đạt chuẩn tương phản WCAG AA, bộ lọc nhanh `All / Dark / Light` và đồng bộ màu động Material 3 theo thời gian thực. |
| **Phủ kính mờ toàn diện** | Áp dụng thống nhất trên vùng chat chính, thanh Projects liền khối, Automations, Customizations (kèm hiệu ứng mờ dần tiến bộ dưới thanh tiêu đề dính), hộp thoại, tooltip và hỗ trợ Custom CSS tải nóng tức thì. |
| **Chế độ Hình nền Desktop (Làm mờ)** | Hiệu ứng kính Acrylic xuyên thấu tức thì: chọn **Hình nền Desktop (Làm mờ)** trong Quick Panel hoặc Config Studio để làm mờ mịn và nhìn xuyên thấu trực tiếp hình nền Windows Desktop của bạn, không viền sáng ở mép. |
| **Khung hình nền chuẩn xác** | Hình nền bắt đầu ngay dưới thanh menu đen `#111114` (`--atelier-wp-top`), đồng bộ vùng cắt Browser Side Panel và cách ly GPU cho terminal `xterm` mượt tuyệt đối. |
| **Tải ảnh &amp; video từ máy** | Kéo thả hoặc chọn nhiều tệp cùng lúc với **12 định dạng** tối đa **512 MiB**, truyền tải theo luồng không ngốn RAM, thanh tiến trình XHR, tự trích xuất ảnh đại diện video và công tắc áp dụng ngay. |
| **Ứng dụng Desktop Windows Native** | Trình bao C# WebView2 biên dịch độc lập không phụ thuộc ngoài (`dist/Antigravity Enhanced.exe`), logo Prismatic **A + Enhanced** không khung, phông Google Sans &amp; Google Sans Code, đồng bộ thanh tiêu đề DWM Sáng/Tối và kích hoạt đơn phiên bản. |
| **Swarm UI tức thì &amp; Model Selector** | Giám sát CDP thụ động (`Target.setDiscoverTargets`) áp giao diện kính mờ và viền động 4 màu cho iframe Swarm mới trong `<500ms`; bổ sung logo SVG nhà cung cấp, ngăn `Orchestrator`, hiệu ứng chữ 4 màu ở mức suy luận cao nhất và đồng bộ hạn mức tài khoản thực. |
| **Quick Panel &amp; Đồng bộ 6 ngôn ngữ** | Bảng điều khiển nhanh xuyên thấu (`Ctrl+Shift+Alt+T` hoặc nút bánh răng trắng `⚙`) cuộn chọn đủ 16 preset, đổi hình nền trực tiếp và đồng bộ 2 chiều thời gian thực qua **VI, EN, ZH, ES, FR, HI**. |

---

## Bộ sưu tập 16 Preset thiết kế

Toàn bộ 16 bảng màu trong [`src/themes/presets.mjs`](../src/themes/presets.mjs) đều được cân chỉnh đạt chuẩn **WCAG AA** (`>= 4.5:1`), hoạt động sắc nét trên cả chế độ kính mờ và bề mặt đặc.

| Tên Preset | Mã định danh | Chế độ | Bảng màu 4 tông | Phong cách |
| --- | --- | :---: | --- | --- |
| **Midnight Glass** | `midnight-glass` | Tối | `#090D16` · `#111827` · `#38BDF8` · `#E2E8F0` | Kính mờ xanh sapphire sâu với viền tinh thể sắc nét |
| **Obsidian Slate** | `obsidian-slate` | Tối | `#0B0C10` · `#161821` · `#818CF8` · `#F1F5F9` | Than chì trung tính phối ánh tím indigo hiện đại |
| **Tokyo Night** | `tokyo-night` | Tối | `#1A1B26` · `#24283B` · `#7AA2F7` · `#C0CAF5` | Nền chàm đêm Tokyo kinh điển cùng sắc nhấn xanh tím |
| **Sakura** | `sakura` | Tối | `#140D15` · `#1F1422` · `#F472B6` · `#FCEEF5` | Sắc hồng anh đào nổi bật trên nền kính đêm mận tím |
| **Crimson** | `crimson` | Tối | `#12090C` · `#1E1015` · `#F43F5E` · `#F9ECEF` | Đỏ ruby rực sắc trên nền kính đen rượu vang mạnh mẽ |
| **Catppuccin Mocha** | `catppuccin-mocha` | Tối | `#1E1E2E` · `#26263A` · `#CBA6F7` · `#CDD6F4` | Tông Mocha êm dịu kết hợp sắc tím oải hương pastel |
| **Dracula** | `dracula` | Tối | `#282A36` · `#313444` · `#BD93F9` · `#F8F8F2` | Bảng màu Dracula huyền thoại với tím điện và hồng neon |
| **Rosé Pine** | `rose-pine` | Tối | `#191724` · `#1F1D2E` · `#EBBCBA` · `#E0DEF4` | Hồng phấn trầm tinh tế hòa quyện nền thông đêm dịu mắt |
| **Gruvbox Dark** | `gruvbox` | Tối | `#1D2021` · `#282828` · `#FABD2F` · `#EBDBB2` | Nâu espresso retro ấm áp cùng vàng hổ phách cổ điển |
| **Cyberpunk** | `cyberpunk` | Tối | `#0D091A` · `#17102B` · `#FF2E97` · `#F3ECFF` | Hồng magenta và xanh cyan tương lai trên nền đêm synthwave |
| **Emerald Forest** | `emerald` | Tối | `#091512` · `#10221D` · `#34D399` · `#E6F7F1` | Ngọc lục bảo tươi mát trên nền rừng thông sâu tập trung |
| **Amethyst** | `amethyst` | Tối | `#110D1D` · `#1B142E` · `#A855F7` · `#F1ECFC` | Thạch anh tím hoàng gia trên nền vũ trụ chàm sâu |
| **Frosted Daylight** | `frosted-daylight` | Sáng | `#F3F6FB` · `#FFFFFF` · `#2563EB` · `#0F172A` | Kính trắng ban ngày trong trẻo với điểm nhấn xanh cobalt |
| **Warm Paper** | `warm-paper` | Sáng | `#F7F4EC` · `#FFFDF8` · `#B94F2A` · `#1E1A16` | Giấy ngà ấm áp phối đất nung giúp giảm mỏi mắt khi đọc lâu |
| **Nord Snow** | `nord-snow` | Sáng | `#ECEFF4` · `#F8FAFC` · `#4C6F99` · `#2E3440` | Tuyết Bắc Âu thanh nhẹ với sắc xanh băng chuẩn tương phản |
| **Sakura Dawn** | `sakura-day` | Sáng | `#FFF5F8` · `#FFFFFF` · `#DB2777` · `#2A1220` | Kính sáng anh đào bình minh kết hợp sắc hồng đậm sắc sảo |

---

## Tải tệp từ máy & Kính mờ Desktop

Không dùng Wallpaper Engine? Bạn vẫn có hai cách cực gọn để tạo hình nền cho Antigravity:

### Chế độ Hình nền Desktop (Làm mờ) — Kiểu Acrylic

Chọn **`Hình nền Desktop (Làm mờ)`** trong **Quick Panel** hoặc bấm **Use Desktop Wallpaper (Blurred)** trong **Config Studio** để nhìn xuyên thấu trực tiếp hình nền Windows Desktop của bạn qua lớp kính mờ Acrylic — không cần tải tệp, không viền sáng ở mép, tôn trọng đầy đủ mọi thanh trượt độ mờ và vùng cắt.

### Tải ảnh & video từ máy tính (tối đa 512 MiB)

Kéo thả ảnh hoặc video cá nhân trực tiếp vào Config Studio (`POST /api/wallpapers/upload?apply=1|0`):

- **12 định dạng hỗ trợ:** `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.bmp` (ảnh) &amp; `.mp4`, `.webm`, `.mov`, `.m4v`, `.mkv` (video).
- **Ghi luồng không đệm RAM:** Hỗ trợ tệp tới **512 MiB** ghi thẳng xuống đĩa, tự tạo ảnh đại diện video 640px (`ffmpeg`), phát chuẩn HTTP `206` Range và tối ưu 1 chạm **Convert to Eco Video** cho tệp `.mkv`/4K nặng.

---

## Gỡ cài đặt & Xử lý sự cố

### Gỡ cài đặt hoàn tác 1 chạm

**Windows:** Nhấp đúp **[`uninstall.cmd`](../uninstall.cmd)** hoặc chạy lệnh sau trong PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
# Tùy chọn: xóa luôn cấu hình, hình nền đã tải lên và thư mục %LOCALAPPDATA%\AntigravityEnhanced:
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1 -PurgeData
```

**macOS & Linux:** Chạy **[`uninstall.sh`](../uninstall.sh)**:

```bash
./uninstall.sh
# Tùy chọn: xóa luôn cấu hình, hình nền đã tải lên và thư mục cài đặt:
./uninstall.sh --purge-data
```

Trình gỡ cài đặt sẽ rút toàn bộ CSS/runtime qua CDP, tắt gọn dịch vụ nền và ứng dụng Desktop, xóa lối tắt cùng plugin, đồng thời khôi phục **chính xác 100% shortcut `.lnk` gốc của Antigravity**.

### Xử lý sự cố thường gặp

| Tình huống | Nguyên nhân &amp; Cách khắc phục |
| --- | --- |
| **Đã cài xong nhưng giao diện chưa đổi ngay** | Cửa sổ Antigravity được mở trước khi cài nên chưa bật cổng CDP. Hãy đóng và mở lại Antigravity **1 lần duy nhất** từ shortcut Desktop/Start Menu để bộ khởi chạy kép tự động gắn CDP. |
| **AI Agent cài xong nhưng chưa tự bật cửa sổ Desktop App** | Phiên chạy ngầm của Agent (`NON_INTERACTIVE_DESKTOP`) không được phép mở cửa sổ GUI trực tiếp. Hãy nhấp đúp **`dist/Antigravity Enhanced.exe`** hoặc biểu tượng trên Desktop. |
| **Video nền 4K / MKV / MOV làm tăng tải GPU** | Vào mục **Wallpaper Engine** trong Config Studio, bấm **Convert to Eco Video** trên thẻ bị cảnh báo (`eco-720p24` hoặc `balanced-1080p30`) và giữ bật **Eco Mode** để tự dừng khi thu nhỏ cửa sổ. |
| **Thư viện Wallpaper Engine nằm ở ổ đĩa đặc biệt** | Bấm **Rescan Steam** trong Config Studio hoặc thêm trực tiếp thư mục tùy chọn của bạn trong trang Wallpaper Engine. |
| **Kiểm tra trạng thái hoạt động &amp; kiểm thử** | Kiểm tra `http://127.0.0.1:19420/api/health` trả về `"ok": true`, chạy `npm run autostart:status`, hoặc chạy `npm test` trong thư mục cài đặt. |

---

<p align="center">
  Phát hành theo giấy phép <a href="../LICENSE">GNU General Public License v3.0</a> · Xem nhật ký thay đổi đầy đủ tại <a href="../CHANGELOG.md">CHANGELOG.md</a>
</p>
