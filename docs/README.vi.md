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
  Bộ tùy biến giao diện kính mờ chuẩn <strong>Zero-ASAR</strong> cho <strong>Antigravity</strong> — 16 bộ chủ đề Material 3 Expressive, chế độ <strong>Hình nền Desktop (Làm mờ)</strong> kiểu kính Acrylic, tải trực tiếp ảnh &amp; video nền tới 512&nbsp;MiB, tự động quét Steam Wallpaper Engine, đồng bộ giao diện Swarm UI tức thì và ứng dụng Desktop Windows Native không viền.
</p>

<p align="center">
  <img alt="Zero-ASAR" src="https://img.shields.io/badge/Zero--ASAR-100%25%20An%20to%C3%A0n-34A853?style=flat-square" />
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/Ph%E1%BB%A5%20thu%E1%BB%99c-0%20g%C3%B3i%20npm-4285F4?style=flat-square" />
  <img alt="Node.js 18+" src="https://img.shields.io/badge/Node.js-%3E%3D18%20(22%2B%20LTS)-FBBC04?style=flat-square" />
  <img alt="16 Theme Presets" src="https://img.shields.io/badge/Ch%E1%BB%A7%20%C4%91%E1%BB%81-16%20Preset-EA4335?style=flat-square" />
  <img alt="6 Languages" src="https://img.shields.io/badge/Ng%C3%B4n%20ng%E1%BB%AF-6%20UI%20%26%20T%C3%A0i%20li%E1%BB%87u-4285F4?style=flat-square" />
  <a href="../LICENSE"><img alt="GPL-3.0 License" src="https://img.shields.io/badge/Gi%E1%BA%A5y%20ph%C3%A9p-GPL--3.0-34A853?style=flat-square" /></a>
</p>

<p align="center">
  <a href="#giới-thiệu-sản-phẩm">Demo &amp; Video</a> ·
  <a href="#cài-đặt-nhanh">Cài đặt nhanh</a> ·
  <a href="#bảng-tính-năng-nổi-bật">Tính năng</a> ·
  <a href="#bộ-sưu-tập-16-preset-thiết-kế">16 Preset</a> ·
  <a href="#tải-media-từ-máy--wallpaper-engine">Hình nền</a> ·
  <a href="#kiến-trúc--bảo-mật-zero-asar">Kiến trúc</a> ·
  <a href="#cấu-trúc-thư-mục--demo">Thư mục</a> ·
  <a href="#gỡ-cài-đặt--xử-lý-sự-cố">Gỡ cài đặt</a>
</p>

---

## Giới thiệu sản phẩm

<p align="center">
  <a href="media/antigravity-enhanced-promo.mp4">
    <img src="media/promo-preview.gif" alt="Antigravity Enhanced — Video giới thiệu biến đổi giao diện Antigravity Trước → Sau" width="100%" />
  </a>
</p>

<p align="center">
  <strong>
    <a href="media/antigravity-enhanced-promo.mp4">Xem video quảng cáo 28 giây — 1920×1080 @ 60fps (H.264 + Nhạc nền AAC Stereo)</a>
  </strong>
  &nbsp;·&nbsp;
  <a href="media/README.md">Mở thư mục Media Demo &amp; ảnh độ phân giải gốc</a>
  <br />
  <sub>6 hồi trình diễn biến đổi Trước → Sau của không gian Antigravity: giao diện phẳng đơn sắc → sóng ánh sáng lăng kính 4 màu → Midnight Glass + Swarm Side Panel kính mờ → Sakura + Quick Panel M3 trực tiếp → Crimson Customizations mờ dần thanh dính → Ứng dụng Desktop Native 16 Preset &amp; Tải tệp cục bộ 512 MiB.</sub>
</p>

### Thư viện ảnh giao diện thực tế

<p align="center">
  <a href="media/antigravity-workspace-midnight.png">
    <img src="media/antigravity-workspace-midnight.png" alt="Không gian Antigravity — Midnight Glass + Swarm Side Panel kính mờ" width="100%" />
  </a>
  <br />
  <strong>Không gian Antigravity — Midnight Glass + Swarm Side Panel kính mờ</strong><br />
  <sub>Ảnh thực tế dựng từ CSS &amp; runtime biên dịch trên nền cực quang khớp chuẩn dưới thanh menu <code>30px</code>: thanh bên và khung hội thoại kính mờ, diff mã <code>+42 -8</code> + nút <code>Review</code>, khung soạn thảo nổi (chữ 4 màu động <code>Extra High</code>, vòng ngữ cảnh trắng, chỉ báo <code>Turbo</code> đỏ) cùng bảng Swarm UI Side Panel viền 4 màu chuyển động.</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="media/antigravity-workspace-sakura.png">
        <img src="media/antigravity-workspace-sakura.png" alt="Không gian Antigravity — Kính mờ Sakura + Quick Panel M3 trực tiếp" width="100%" />
      </a>
      <br />
      <strong>Kính mờ Sakura + Bảng điều khiển nhanh Quick Panel M3</strong><br />
      <sub>Hình nền hoàng hôn hoa anh đào, thanh bên và luồng trò chuyện kính mờ ánh hồng cùng Quick Panel xuyên thấu mở trực tiếp (<code>Sakura ✓</code>, cuộn chọn 16 preset, thanh trượt <code>Glass Blur</code>, Custom CSS, <code>Open Setting ↗</code>).</sub>
    </td>
    <td width="50%" valign="top">
      <a href="media/antigravity-customizations-fade.png">
        <img src="media/antigravity-customizations-fade.png" alt="Customizations Crimson — Hiệu ứng mờ dần tiến bộ dưới thanh tiêu đề dính" width="100%" />
      </a>
      <br />
      <strong>Crimson Customizations — Hiệu ứng mờ dần dưới thanh dính</strong><br />
      <sub>Kính mờ đỏ rượu vang trên nền lụa thẫm với các thẻ plugin/Marketplace tan mịn tự nhiên khi cuộn qua thanh tìm kiếm và tab cố định phía trên.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="media/studio-presets-dark.png">
        <img src="media/studio-presets-dark.png" alt="Config Studio Chế độ Tối — Thư viện 16 Preset" width="100%" />
      </a>
      <br />
      <strong>Config Studio Chế độ Tối — Thư viện 16 Preset</strong><br />
      <sub>Ứng dụng Desktop không viền với logo Prismatic <strong>A + Enhanced</strong>, bộ chữ Google Sans, bộ lọc <code>All (16) / Dark (12) / Light (4)</code>, chỉ báo <code>CDP</code> thời gian thực và nút đổi 6 ngôn ngữ.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="media/studio-sakura-crimson.png">
        <img src="media/studio-sakura-crimson.png" alt="Đồng bộ màu động Dynamic Color Sakura & Crimson" width="100%" />
      </a>
      <br />
      <strong>Đồng bộ màu động Material 3 (Sakura &amp; Crimson)</strong><br />
      <sub>Tự động phối sắc nhấn lên thanh điều hướng, công tắc, mục kiểu chữ và thanh trượt kính mờ (<code>Backdrop Blur</code> &amp; <code>Surface Opacity</code>) ngay khi chọn chủ đề.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="media/studio-light-mode.png">
        <img src="media/studio-light-mode.png" alt="Config Studio Chế độ Sáng Material 3" width="100%" />
      </a>
      <br />
      <strong>Chế độ Sáng Material 3 &amp; Đồng bộ Windows 11 DWM</strong><br />
      <sub>Bề mặt sáng thanh thoát đồng bộ trực tiếp với thanh tiêu đề Windows 11 DWM cùng các chủ đề sáng đạt chuẩn tương phản WCAG AA như <code>Sakura Dawn</code>.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="media/studio-wallpaper-upload.png">
        <img src="media/studio-wallpaper-upload.png" alt="Tải ảnh/video từ máy tính + Cố vấn tài nguyên + Eco Video" width="100%" />
      </a>
      <br />
      <strong>Tải ảnh &amp; video từ máy (512 MiB) &amp; Cố vấn tài nguyên</strong><br />
      <sub>Khu vực kéo thả trực quan với công tắc <code>Apply immediately</code>, nút 1 chạm <code>Hình nền Desktop (Làm mờ)</code>, thống kê VRAM GPU thực tế và chuyển đổi <code>Convert to Eco Video</code> không làm hỏng tệp gốc.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <a href="media/quick-panel-showcase.png">
    <img src="media/quick-panel-showcase.png" alt="Cận cảnh Quick Panel M3 Expressive trong ứng dụng" width="100%" />
  </a>
  <br />
  <strong>Cận cảnh Bảng điều khiển nhanh Quick Panel M3 Expressive</strong><br />
  <sub>Quick Panel nổi xuyên thấu (<code>Ctrl+Shift+Alt+T</code> hoặc bánh răng trắng <code>⚙</code> góc dưới bên phải) cuộn mượt toàn bộ 16 preset, chuyển nhanh sang <code>Hình nền Desktop (Làm mờ)</code>, thanh trượt độ mờ kính, bật tắt Custom CSS và nút <code>Open Setting ↗</code>.</sub>
</p>

---

## Cài đặt nhanh

Chọn một trong hai cách cài đặt tối giản — **không cần `npm install`**, **không chỉnh sửa `app.asar`**, và **hoàn tác 1 chạm**.

### Cách 1: Bộ cài 1 chạm cho Windows (Khuyên dùng)

Mở **PowerShell** và dán đúng 1 dòng lệnh sau (không cần cài sẵn Git):

```powershell
irm https://raw.githubusercontent.com/HaydernCenterpoint/Antigravity-Enhanced/main/install.ps1 | iex
```

**Hoặc cài từ bản ZIP:** Tải kho mã nguồn từ [GitHub](https://github.com/HaydernCenterpoint/Antigravity-Enhanced), giải nén và nhấp đúp **[`install.cmd`](../install.cmd)** (tự động gọi [`install.ps1`](../install.ps1) ở chế độ cục bộ).

Trình cài đặt sẽ tự động xử lý trọn gói:
1. Kiểm tra **Node.js `>= 18`** (khuyên dùng `22+` LTS cho WebSocket/CDP tích hợp) và gợi ý cài nhanh qua `winget` nếu máy chưa có.
2. Cài đặt gọn gàng vào `%LOCALAPPDATA%\AntigravityEnhanced` (dùng `git` hoặc tự tải ZIP trực tiếp từ GitHub).
3. Biên dịch ứng dụng Desktop Windows độc lập (**`dist/Antigravity Enhanced.exe`**) và tạo lối tắt trên Desktop &amp; Start Menu.
4. Tự động quét thư viện **Wallpaper Engine** trên Steam và bản độc lập qua mọi ổ đĩa &amp; Registry.
5. Sao lưu toàn bộ shortcut `.lnk` gốc của Antigravity và bật chế độ **Tự khởi động ngầm cùng Antigravity**.
6. Khởi chạy dịch vụ Config Studio (`http://127.0.0.1:19420`), tự áp dụng ngay vào cửa sổ Antigravity đang mở và mở ứng dụng Desktop Native.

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

| Nhóm tính năng | Chi tiết kỹ thuật |
| --- | --- |
| **16 Preset Thiết kế** | 12 chủ đề Tối + 4 chủ đề Sáng đạt chuẩn tương phản WCAG AA, bộ lọc nhanh `All / Dark / Light` và đồng bộ màu động Material 3 theo thời gian thực. |
| **Phủ kính mờ toàn diện** | Áp dụng thống nhất trên vùng chat chính, thanh Projects liền khối, Automations, Customizations (kèm hiệu ứng mờ dần tiến bộ dưới thanh tiêu đề dính), hộp thoại, tooltip và hỗ trợ Custom CSS tải nóng tức thì. |
| **Chế độ Hình nền Desktop (Làm mờ)** | Hiệu ứng kính Acrylic xuyên thấu tức thì: chọn **Hình nền Desktop (Làm mờ)** trong Quick Panel hoặc Config Studio để làm mờ mịn và nhìn xuyên thấu trực tiếp hình nền Windows Desktop của bạn, không viền sáng ở mép. |
| **Khung hình nền chuẩn xác** | Hình nền bắt đầu ngay dưới thanh tiêu đề trên (`--atelier-wp-top`), đồng bộ vùng cắt Browser Side Panel và cách ly GPU cho terminal `xterm` mượt tuyệt đối. |
| **Tải ảnh &amp; video từ máy** | Kéo thả hoặc chọn nhiều tệp cùng lúc với **12 định dạng** tối đa **512 MiB**, truyền tải theo luồng không ngốn RAM, thanh tiến trình XHR, tự trích xuất ảnh đại diện video và công tắc áp dụng ngay. |
| **Tự động quét Wallpaper Engine** | Không cần nhập đường dẫn thủ công: tự đọc Windows Registry, quét đa ổ đĩa `C:`–`Z:`, phân tích `libraryfolders.vdf`, bản cài độc lập, tiến trình đang chạy và tệp `config.json`. |
| **Cố vấn tài nguyên &amp; Eco MP4** | Tự phân hạng phần cứng (CPU/RAM/VRAM GPU), 10 quy tắc cảnh báo hiệu năng, chuyển đổi Eco H.264 MP4 1 chạm (`720p24` / `1080p30` / `1440p30`) kèm nút **Khôi phục gốc** và `ecoMode` tự tạm dừng khi thu nhỏ cửa sổ. |
| **Ứng dụng Desktop Windows Native** | Trình bao C# WebView2 biên dịch độc lập không phụ thuộc ngoài (`dist/Antigravity Enhanced.exe`), logo Prismatic **A + Enhanced** không khung, phông Google Sans &amp; Google Sans Code, đồng bộ thanh tiêu đề DWM Sáng/Tối và kích hoạt đơn phiên bản. |
| **Swarm UI tức thì &amp; Model Selector** | Giám sát CDP thụ động (`Target.setDiscoverTargets`) áp giao diện kính mờ và viền động 4 màu cho iframe Swarm mới trong `<500ms`; bổ sung logo SVG nhà cung cấp, ngăn `Orchestrator`, hiệu ứng chữ 4 màu ở mức suy luận cao nhất và đồng bộ hạn mức tài khoản thực. |
| **Quick Panel &amp; Đồng bộ 6 ngôn ngữ** | Bảng điều khiển nhanh xuyên thấu (`Ctrl+Shift+Alt+T` hoặc nút bánh răng trắng `⚙`) cuộn chọn đủ 16 preset, đồng bộ 2 chiều thời gian thực qua SSE với **VI, EN, ZH, ES, FR, HI**. |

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

## Tải Media từ máy & Wallpaper Engine

### Chế độ Hình nền Desktop (Làm mờ) — Kiểu Acrylic

Muốn có hiệu ứng kính mờ Acrylic nhìn xuyên thấu ra màn hình nền Windows ngay lập tức mà không cần tải tệp hay cài Wallpaper Engine? Chỉ cần chọn **`Hình nền Desktop (Làm mờ)`** trong **Quick Panel** hoặc bật ngay tại **Config Studio**:

- **Xuyên thấu hình nền Windows trực tiếp:** Tự động nhận diện hình nền Desktop Windows hiện tại (hỗ trợ dự phòng ảnh xem trước từ Wallpaper Engine), truyền tải mượt qua `/api/desktop-wallpaper` và CDP blob, kèm làm mờ vượt khung (overscan) triệt tiêu hoàn toàn viền trắng ở các cạnh.
- **Tương thích trọn vẹn hiệu ứng kính:** Tôn trọng đầy đủ thanh trượt độ mờ kính, độ trong suốt bề mặt, lớp phủ tối, khung nền `--atelier-wp-top` dưới thanh menu và vùng cắt Browser Side Panel.

### Thông số tải ảnh & video cục bộ

Bạn **không bắt buộc** phải cài Wallpaper Engine mới có thể dùng hình nền tĩnh hay video động. Chỉ cần kéo thả trực tiếp tệp từ máy tính vào Config Studio (`POST /api/wallpapers/upload?apply=1|0`):

- **12 định dạng được hỗ trợ:**
  - **Ảnh (7):** `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.bmp`
  - **Video (5):** `.mp4`, `.webm`, `.mov`, `.m4v`, `.mkv`
- **Dung lượng tối đa:** **512 MiB** mỗi tệp (`536,870,912` byte), kiểm soát chặt cả `Content-Length` lẫn truyền tải phân mảnh với mã bảo vệ HTTP `413`.
- **Ghi luồng không đệm RAM:** Luồng nhị phân ghi trực tiếp xuống `.tmp-uploads/*.part` cùng phân vùng Vault rồi chuyển nguyên tử O(1), không nạp toàn bộ tệp vào bộ nhớ RAM và tự dọn sạch tệp tạm nếu hủy ngang.
- **Tự động tạo ảnh xem trước & phát Range 206:** Video tải lên tự động trích xuất khung hình đại diện JPEG 640px (`preview.jpg` qua `ffmpeg`, bỏ qua an toàn nếu không có `ffmpeg`) và phát chuẩn HTTP `206 Partial Content` kèm bộ nhớ đệm `ETag`.
- **Cảnh báo & Tối ưu Eco thông minh:** Các định dạng nặng (`.mkv`, `.mov`) hoặc video 4K/60fps được **Cố vấn tài nguyên** gắn nhãn và đề xuất chuyển đổi 1 chạm sang Eco H.264 MP4 (`libx264`, `yuv420p`, `-an`, `+faststart`) kèm khả năng khôi phục bản gốc không mất dữ liệu.

### Tự động phát hiện Wallpaper Engine

Nếu máy đã cài Wallpaper Engine (bản Steam hoặc bản độc lập), [`src/wallpaper/discovery.mjs`](../src/wallpaper/discovery.mjs) tự động tổng hợp kho hình nền trong `<50ms` (bộ đệm 30 giây) từ 6 nguồn:

1. **Windows Registry:** Truy vấn `HKCU\Software\Valve\Steam`, `HKLM\SOFTWARE\WOW6432Node\Valve\Steam`, `HKLM\SOFTWARE\Valve\Steam`, `Uninstall\Steam App 431960` và `HKCU\Software\WallpaperEngine`.
2. **Quét đa ổ đĩa (`C:\`–`Z:\`):** Kiểm tra nhanh các ổ đĩa logic đang gắn cho thư mục Steam, `SteamLibrary`, Workshop `431960` và thư mục Wallpaper Engine độc lập mà không duyệt đệ quy tốn tài nguyên.
3. **Đọc `libraryfolders.vdf`:** Tự động mở rộng tất cả thư viện game Steam đặt ở ổ đĩa phụ.
4. **Nhận diện tiến trình đang chạy:** Đọc đường dẫn cài đặt từ `wallpaper64.exe` / `wallpaper32.exe` đang hoạt động.
5. **Phân tích `config.json`:** Tự lấy hình nền desktop đang dùng (`selectedwallpapers`), danh sách phát và thư mục dự án tùy chọn.
6. **Hỗ trợ đầy đủ định dạng WE:** Nhập mượt `video`, `web`, `scene-spritesheet`, `scene.pkg` (bộ ghép đa lớp v5 + `Capture Exact (WE)`) cùng tra cứu trực tiếp bằng đường dẫn/ID Steam Workshop.

---

## Kiến trúc & Bảo mật Zero-ASAR

Antigravity Enhanced được thiết kế theo triết lý **bất biến & an toàn tuyệt đối** qua mọi bản cập nhật của Antigravity:

- **Cam kết Zero-ASAR:** Tuyệt đối không sửa `app.asar`, tệp thực thi Antigravity, cơ sở dữ liệu nội bộ hay `~/.gemini/config/config.json`.
- **0 gói npm bên ngoài:** Viết 100% bằng module tích hợp của Node.js — không `node_modules`, loại bỏ hoàn toàn rủi ro chuỗi cung ứng.
- **0 điểm tiêm mã HTML:** Mã nguồn Studio, CLI và Runtime cam kết không sử dụng `innerHTML`, `outerHTML` hay `insertAdjacentHTML`.
- **Chỉ lắng nghe nội bộ (Loopback):** Dịch vụ chỉ mở tại `127.0.0.1:19420` kèm kiểm tra chặt `Host` / `Origin` và chặn Path Traversal khi tải tệp.
- **Sao lưu shortcut nguyên vẹn:** Mọi tệp `.lnk` gốc được lưu tại `.atelier-data/backups/autostart-shortcuts.json` trước khi bọc và khôi phục nguyên bản khi gỡ bỏ.

```text
+-----------------------------------+      HTTP / SSE (127.0.0.1:19420)      +-------------------------------+
|  Ứng dụng Desktop Native (WV2)    | <------------------------------------> |  Dịch vụ Config Studio & Vault|
|  dist/Antigravity Enhanced.exe    |      Upload 512 MiB / Cố vấn VRAM      |  sidecars/daemon/main.mjs     |
+-----------------------------------+                                        +---------------+---------------+
                                                                                             |
                                                                            CDP thụ động (Target.setDiscoverTargets)
                                                                            Không đụng chạm app.asar
                                                                                             v
                                                                             +-------------------------------+
                                                                             |  Cửa sổ Antigravity Electron  |
                                                                             |  • 16 Preset & Kính mờ đồng bộ|
                                                                             |  • Nền khớp dưới thanh menu   |
                                                                             |  • Swarm UI tức thì & Quick   |
                                                                             +-------------------------------+
```

---

## Cấu trúc thư mục & Demo

```text
Antigravity-Enhanced/
├── install.ps1 / install.cmd        # Bộ cài Windows 1 chạm (PowerShell 5.1 + nhấp đúp)
├── uninstall.ps1 / uninstall.cmd    # Bộ gỡ 1 chạm (khôi phục nguyên trạng shortcut .lnk)
├── INSTALL_AGENT.md                 # Quy trình cài đặt chuẩn cho Antigravity AI Agent
├── CHANGELOG.md                     # Lịch sử phiên bản chi tiết
├── LICENSE                          # Giấy phép GNU GPL v3.0
├── assets/
│   ├── antigravity-enhanced-logo.svg # Biểu trưng Prismatic A + Enhanced không viền
│   └── logo.svg                     # Biểu tượng dạng huy hiệu
├── cli/
│   ├── install-plugin.mjs           # CLI cài đặt tự động --agent --json --dry-run
│   ├── desktop-app.mjs              # Trình biên dịch C# WebView2 & tạo lối tắt
│   ├── autostart.mjs                # Quản lý tự khởi động & sao lưu .lnk
│   ├── studio.mjs / inject.mjs / remove.mjs
├── docs/
│   ├── README.vi.md                 # Tài liệu Tiếng Việt (trang hiện tại)
│   ├── README.zh.md                 # Tài liệu Tiếng Trung Giản thể
│   ├── README.es.md                 # Tài liệu Tiếng Tây Ban Nha
│   ├── README.fr.md                 # Tài liệu Tiếng Pháp
│   ├── README.hi.md                 # Tài liệu Tiếng Hindi
│   └── media/                       # Thư mục ảnh & video Demo sản phẩm (8 PNG + MP4 + GIF + README)
│       ├── README.md                # Danh mục tài nguyên Media Demo & thông số kỹ thuật
│       ├── antigravity-enhanced-promo.mp4     # Video quảng cáo 28s 1920×1080 @ 60fps H.264 + AAC stereo
│       ├── promo-preview.gif                  # Ảnh động 10.5s xem trước biến đổi Trước → Sau
│       ├── antigravity-workspace-midnight.png # Không gian Antigravity Midnight Glass + Swarm Side Panel
│       ├── antigravity-workspace-sakura.png   # Không gian Antigravity Sakura + Quick Panel M3 trực tiếp
│       ├── antigravity-customizations-fade.png # Crimson Customizations hiệu ứng mờ dần thanh dính
│       ├── studio-presets-dark.png            # Config Studio thư viện 16 Preset chế độ Tối
│       ├── studio-sakura-crimson.png          # Config Studio đồng bộ màu động Sakura/Crimson
│       ├── studio-light-mode.png              # Config Studio chế độ Sáng Material 3 & DWM
│       ├── studio-wallpaper-upload.png        # Khu vực tải ảnh/video 512 MiB & Cố vấn tài nguyên
│       └── quick-panel-showcase.png           # Cận cảnh Quick Panel M3 xuyên thấu trong ứng dụng
├── sidecars/daemon/                 # Dịch vụ nền HTTP/SSE & giám sát CDP thụ động
├── skills/atelier/SKILL.md          # Định nghĩa kỹ năng tích hợp cho AI Agent
├── src/
│   ├── autostart/                   # Cơ chế khởi chạy kép & sao lưu lối tắt Windows
│   ├── cdp/                         # Giao vận CDP & tiêm giao diện Swarm tức thì
│   ├── config/                      # Kiểm định cấu hình, lưu trữ bền vững, định tuyến đường dẫn
│   ├── desktop/                     # Trình tạo ứng dụng C# WebView2 & biểu tượng ICO đa kích thước
│   ├── runtime/                     # Quick Panel trong app, tính tọa độ khung nền, bộ dựng WebGL
│   ├── server/                      # API nội bộ 127.0.0.1, tải luồng 512 MiB, phát Range 206
│   ├── themes/                      # 16 preset WCAG AA, trình biên dịch CSS, logo SVG các mô hình AI
│   └── wallpaper/                   # Tự quét WE, Vault, Cố vấn tài nguyên, Eco MP4, giải mã scene.pkg v5
├── studio/                          # Giao diện Config Studio Material 3 Expressive (6 ngôn ngữ)
└── test/                            # Bộ kiểm thử tích hợp node:test (npm test)
```

---

## Gỡ cài đặt & Xử lý sự cố

### Gỡ cài đặt hoàn tác 1 chạm

Nhấp đúp **[`uninstall.cmd`](../uninstall.cmd)** hoặc chạy lệnh sau trong PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
# Tùy chọn: xóa luôn cấu hình, hình nền đã tải lên và thư mục %LOCALAPPDATA%\AntigravityEnhanced:
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1 -PurgeData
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
