<p align="center">
  <a href="https://codeon.ai">
    <picture>
      <source srcset=".github/assets/logo-ornate-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset=".github/assets/logo-ornate-light.svg" media="(prefers-color-scheme: light)">
      <img src=".github/assets/logo-ornate-light.svg" alt="Codeon logo">
    </picture>
  </a>
</p>
<p align="center">Açık kaynaklı yapay zeka kodlama asistanı.</p>
<p align="center">
  <a href="https://codeon.ai/discord"><img alt="Discord" src="https://img.shields.io/discord/1391832426048651334?style=flat-square&label=discord" /></a>
  <a href="https://www.npmjs.com/package/@codeon/cli"><img alt="npm" src="https://img.shields.io/npm/v/@codeon/cli?style=flat-square" /></a>
  <a href="https://github.com/anomalyco/codeon/actions/workflows/release.yml"><img alt="Build status" src="https://img.shields.io/github/actions/workflow/status/anomalyco/codeon/release.yml?style=flat-square&branch=dev" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zht.md">繁體中文</a> |
  <a href="README.ko.md">한국어</a> |
  <a href="README.de.md">Deutsch</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.fr.md">Français</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.da.md">Dansk</a> |
  <a href="README.ja.md">日本語</a> |
  <a href="README.pl.md">Polski</a> |
  <a href="README.ru.md">Русский</a> |
  <a href="README.bs.md">Bosanski</a> |
  <a href="README.ar.md">العربية</a> |
  <a href="README.no.md">Norsk</a> |
  <a href="README.br.md">Português (Brasil)</a> |
  <a href="README.th.md">ไทย</a> |
  <a href="README.tr.md">Türkçe</a> |
  <a href="README.uk.md">Українська</a> |
  <a href="README.bn.md">বাংলা</a> |
  <a href="README.gr.md">Ελληνικά</a> |
  <a href="README.vi.md">Tiếng Việt</a>
</p>

[![Codeon Terminal UI](services/site/public/v1/docs/assets/lander/screenshot.png)](https://codeon.ai)

---

### Kurulum

```bash
# YOLO
curl -fsSL https://codeon.ai/v2/install | bash

# Paket yöneticileri
npm i -g @codeon/cli@latest      # veya bun/pnpm/yarn
brew install anomalyco/tap/codeon-v2 # macOS ve Linux (önerilir, her zaman güncel)
brew install codeon              # macOS ve Linux (resmi brew formülü, daha az güncellenir)
sudo pacman -S codeon            # Arch Linux (Stable)
paru -S codeon-beta              # Arch Linux (Latest from AUR)
mise use -g codeon               # Tüm işletim sistemleri
nix run github:anomalyco/codeon  # Nix
```

> [!TIP]
> Kurulumdan önce 0.1.x'ten eski sürümleri kaldırın.

### Masaüstü Uygulaması (BETA)

Codeon ayrıca masaüstü uygulaması olarak da mevcuttur. [codeon.ai/download](https://codeon.ai/download) adresinden indirebilirsiniz.

| Platform              | İndirme                            |
| --------------------- | ---------------------------------- |
| macOS (Apple Silicon) | `codeon-desktop-mac-arm64.dmg`   |
| macOS (Intel)         | `codeon-desktop-mac-x64.dmg`     |
| Windows               | `codeon-desktop-win-x64.exe`     |
| Linux                 | `.deb`, `.rpm` veya AppImage       |

```bash
# macOS (Homebrew)
brew install --cask codeon-desktop
```

#### Kurulum Dizini (Installation Directory)

Kurulum betiği, Codeon'u `$HOME/.codeon/bin` dizinine kurar.

### Ajanlar

Codeon, `Tab` tuşuyla aralarında geçiş yapabileceğiniz iki yerleşik (built-in) ajan içerir.

- **build** - Varsayılan, geliştirme çalışmaları için tam erişimli ajan
- **plan** - Analiz ve kod keşfi için salt okunur ajan
  - Varsayılan olarak dosya düzenlemelerini reddeder
  - Bash komutlarını çalıştırmadan önce izin ister
  - Tanımadığınız kod tabanlarını keşfetmek veya değişiklikleri planlamak için ideal

Ayrıca, karmaşık aramalar ve çok adımlı görevler için bir **genel** alt ajan bulunmaktadır.
Bu dahili olarak kullanılır ve mesajlarda `@general` ile çağrılabilir.

[Ajanlar](https://codeon.ai/docs/agents) hakkında daha fazla bilgi edinin.

### Dokümantasyon

Codeon'u nasıl yapılandıracağınız hakkında daha fazla bilgi için [**dokümantasyonumuza göz atın**](https://codeon.ai/docs).

### Katkıda Bulunma

Codeon'a katkıda bulunmak istiyorsanız, lütfen bir pull request göndermeden önce [katkıda bulunma dokümanlarımızı](./CONTRIBUTING.md) okuyun.

### Codeon Üzerine Geliştirme

Codeon ile ilgili bir proje üzerinde çalışıyorsanız ve projenizin adının bir parçası olarak "codeon" kullanıyorsanız (örneğin, "codeon-dashboard" veya "codeon-mobile"), lütfen README dosyanıza projenin Codeon ekibi tarafından geliştirilmediğini ve bizimle hiçbir şekilde bağlantılı olmadığını belirten bir not ekleyin.

---

**Topluluğumuza katılın** [Discord](https://discord.gg/codeon) | [X.com](https://x.com/codeon)
