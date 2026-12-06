# Bölüm arayüzü — tasarım sistemi (öneri)

Durum: öneri, 2026-12-06. `ui/` içinde henüz hiçbir şey bunu kullanmıyor. Onaylanınca
değerler `ui/src/index.css`'e taşınır; tek belirteç kaynağı kuralı (`DESIGN.md`) korunur.

## Ne için

Ürünü bölümlere göre yeniden kuruyoruz. Her proje iki katmandan oluşur:

- **Yönetim paneli:** yalnız insanların karar verdiği yer. Genel bakış, ortak yol haritası,
  kararlar ve talepler burada.
- **Dört bölüm:** Yazılım, Pazarlama, Kreatif, Finans. Her bölümün bir bölüm başı ajanı, bir
  insan karar vericisi, kendi ajanları, süreci ve ayarları vardır.

Bu klasör bu yapının ekranları için ortak dili tutar: kabuk, belirteçler ve bileşen sınıfları.
Ekranlar tasarım tuvalinde çizilir ve orada onaylanır. Ortak dilin tek kaynağı bu klasördür.

| Dosya | İçerik |
|---|---|
| `README.md` | Bu belge: ilkeler, bilgi mimarisi, belirteçler, bileşenler, ekranlar |
| `ux.css` | Belirteçler ve bileşen sınıfları. Tuvaldeki `ux.css` bunun kopyasıdır |

Bölüm oturumları kendi notlarını ayrı dosyaya yazar: `finans-pazarlama.md`, `yonetim.md`,
`kreatif.md`.

## Bilgi mimarisi

- **Proje seçici.** Kenar menünün tepesinde. Birden çok uygulaması olan projede bütün bölüm
  sekmelerinde geçerli bir uygulama süzgeci vardır (Tümü / Uygulama A / Uygulama B).
- **Yönetim paneli:** Genel bakış · Ortak yol haritası · Kararlar · Talepler.
- **Bölümler:** Yazılım · Pazarlama · Kreatif · Finans.
- **Proje:** Proje ayarları. **Organizasyon:** tüm projeler (kenar menünün altında).
- **Her bölüm aynı iskelet:** Gelen işler · Pano · Yol haritası · Kütüphane · Ajanlar · Ayarlar.
- **Mobil alt çubuk:** Panel · Kararlar · Yol haritası · Bölümler · Daha fazla.

## İlkeler

1. **Önce "sizi bekleyen".** Bir insanın onayı ya da kararı gereken her şey turuncu
   "Sizi bekliyor" çipi ve koyu sayı rozetiyle görünür. Gri sayı yalnız bilgidir.
2. **İşi bölüm başı dağıtır.** Gelen işler, bölüm başının planını ve kime dağıttığını gösterir.
   İnsan yalnız karar gerektiğinde araya girer.
3. **Bağlar görünür ve kilitlidir.** Bir iş başka bölümün bir aşamasını bekliyorsa bunu hem
   satırında hem kendi sayfasında söyler. Önceki öğe gelince bekleyen öğenin sahibi uyanır.
4. **Kapı kanıt ister.** Kapılı aşama istediği kanıtları listeler; kanıt eksikken geçilmez.
5. **Bölüm rengi kimliktir, durum değildir.** Bölüm rengi karoda, sekme çizgisinde ve yol haritası
   şeridinde kullanılır. Metin her zaman metin rengindedir. Durum renkleri ayrıdır ve değişmez.
6. **İnsan ve ajan ayrı görünür.** İnsan yuvarlak baş harfle, ajan kapsülle gösterilir.
7. **Yoğunluk bilgiden gelir.** 13–14 px satırlar, ince çizgiler; gölge yalnız açılan
   pencerelerde.
8. **Aynı iskelet, aynı bileşen.** Yeni bölüm ekranı yeni bileşen icat etmez. Gereken bir parça
   yoksa önce buraya eklenir, sonra kullanılır.
9. **Erişilebilir çizilir.** Gerçek `button`, `a` ve `label` kullanılır. Okunan her metin
   zeminine karşı en az 4.5:1 karşıtlıktadır. Mobilde dokunma hedefi en az 44 px'dir.

## Belirteçler

Değerlerin tamamı `ux.css` içindeki `:root` bloğundadır.

### Yüzey ve metin

| Belirteç | Değer | Kullanım |
|---|---|---|
| `--bg` | `#ffffff` | Ana zemin, kartlar |
| `--sidebar` | `#fafafa` | Kenar menü, yan panel, tablo başlığı |
| `--muted` | `#f5f5f5` | Sessiz yüzey, segment zemini, bağ kutusu |
| `--hover` / `--selected` | `#f3f3f3` / `#efefef` | Üzerine gelme / seçili menü |
| `--border` / `--border-strong` | `#e5e5e5` / `#d4d4d4` | Çizgiler / kesikli ve faz çizgileri |
| `--fg` | `#0a0a0a` | Başlık ve vurgulu metin |
| `--fg-2` | `#404040` | Gövde ve satır metni |
| `--fg-muted` | `#6b6b6b` | Üst bilgi. Beyazda 5.3:1, `#f5f5f5`'te 4.9:1, seçili menüde 4.6:1 |
| `--primary` | `#171717` | Birincil düğme |

### Bölüm kimliği

Her bölümün dört tonu vardır: dolgu (karo, sekme çizgisi), açık zemin (seçili satır, şerit),
çizgi ve mürekkep (şerit yazısı).

| Bölüm | Dolgu | Açık zemin | Mürekkep | Karo yazısı (beyaz) |
|---|---|---|---|---|
| Yazılım | `#3b5bdb` | `#edf2ff` | `#364fc7` | 5.7:1 |
| Pazarlama | `#c2410c` | `#fff4e6` | `#9a3412` | 5.2:1 |
| Kreatif | `#9c36b5` | `#f8f0fc` | `#862e9c` | 5.8:1 |
| Finans | `#087f5b` | `#e6fcf5` | `#087f5b` | 5.0:1 |
| Yönetim paneli | `#343a40` | `#f1f3f5` | `#343a40` | 11.5:1 |

Bölüm karosu harf taşır (Y, P, K, F) ve adı her zaman yanında yazılır; renk tek başına anlam
taşımaz.

### Durum

| Durum | Çip zemini / yazısı | Örnek |
|---|---|---|
| Çalışıyor | `#eff6ff` / `#1d4ed8` | Ajan çalışıyor, bölüm başı dağıtıyor |
| Sırada | `#fffbeb` / `#92400e` | Dağıtılacak, başka bölümü bekliyor |
| İnceleme | `#f5f3ff` / `#6d28d9` | İnceleme bekliyor, soru sordu |
| Tamam | `#f0fdf4` / `#15803d` | Dağıtıldı, bağ karşılandı |
| Engelli | `#fef2f2` / `#b91c1c` | Engelli, yetki yok |
| Boşta | `#f5f5f5` / `#525252` | Boşta, geçişte |
| Sizi bekliyor | `#fff7ed` / `#b45309` + `#fdba74` çerçeve | İnsan onayı ya da kararı |

### Aşama izi

10 hücre, her aşama için bir tane: tamamlandı (`#8a8a8a`), şu an (bölüm dolgusu), sizi bekliyor
(`#b45309`), başka bölümü bekliyor (çizgili), atlanır (kesikli çerçeve), sırada (`#e5e5e5`).
Şu anki aşamanın adı satırda yazıyla da verilir; iz tek başına bilgi taşımaz.

### Yazı, köşe, gölge

- Yazı: Inter, yalnız 400 ve 600. Ölçek: 20/28 sayfa başlığı, 16/24 bölüm başlığı, 14/20 gövde,
  13/18 satır, 12/16 üst bilgi, 11/16 büyük harfli etiket.
- Kimlik, sürüm ve sayılar: eş aralıklı yazı (öneride JetBrains Mono; kodda Paper Mono).
- Köşe: 4 (etiket), 6 (düğme, menü), 8 (kart), 12 (kapı, panel), tam yuvarlak (çip, rozet).
- Gölge: `--shadow-sm` seçili segment, `--shadow-pop` açılan pencere ve mobil hızlı düğme.

## Bileşenler

| Bileşen | Sınıflar | Not |
|---|---|---|
| Kabuk | `.app`, `.app-side`, `.app-main` | Kenar menü 248 px; telefonda üst üste diziler |
| Kenar menü | `.side`, `.proj`, `.search`, `.nav-group`, `.nav-item` (`.is-active`), `.nav-count`, `.badge-me`, `.side-foot` | Koyu rozet = sizi bekleyen sayı |
| Bölüm başlığı | `.dh`, `.dh-top`, `.dh-people`, `.dh-bar`, `.tabs`, `.tab` (`.is-active`), `.seg`, `.seg-btn` | Sekme çizgisi `--tab-accent` ile bölüm rengini alır |
| Bölüm karosu | `.dt` + `.dt-yazilim` / `-pazarlama` / `-kreatif` / `-finans` / `-yonetim`, `.dt-talep`, `.dt-kisi`; boy `.dt-sm`, `.dt-lg` | İşin kaynağını gösterir |
| Çip ve etiket | `.chip` + `.st-running` / `-todo` / `-review` / `-done` / `-blocked` / `-idle` / `-me` / `-line`; `.tag` | Etiket: uygulama ve bileşen |
| Düğme | `.btn`, `.btn-primary`, `.btn-ghost`, `.btn-sm`, `.btn-lg`, `.btn-icon` | Mobilde `.btn-lg` (44 px) |
| Kişi ve ajan | `.av` (insan), `.cap` + `.cap-1`…`.cap-10` (ajan) | Kapsül renkleri Paperclip'in ajan kapsülleri |
| Gelen işler | `.inbox`, `.inbox-list`, `.inbox-detail`, `.irow` (`.is-selected`, `.is-read`), `.lockline`, `.plan`, `.plan-row` | Bölüm başının planı detayda |
| Bağ | `.dep` + `.dep-ok` / `.dep-lock` / `.dep-wait` | Karşılandı / kilitli / bekleniyor |
| Pano (hat) | `.pgrid`, `.pphase`, `.phead`, `.pgroup`, `.prow` (`.is-me`), `.tk` + durumlar, `.legend` | Satır başına 10 aşama hücresi |
| İş sayfası | `.crumbs`, `.detail`, `.stepper`, `.step`, `.gate`, `.ev`, `.media`, `.thread`, `.msg`, `.event`, `.composer`, `.props` | Kapı kartı kanıtları ve kararı birlikte gösterir |
| Yol haritası | `.tl`, `.tl-row`, `.tl-track`, `.tl-weeks`, `.bar` + bölüm, `.bar-plan`, `.ms`, `.today`, `.crit`, `.deps` | Diğer bölümlerin bağlı öğeleri kendi kulvarında |
| Ajanlar | `.head-card`, `.acards`, `.acard`, `.spec`, `.perm`, `.rule`, `.src` | Ajan tanımı: görev, bilgi alanı, araçlar, yetkiler, çalışma, kurallar |
| Ayarlar | `.settings`, `.snav`, `.stable`, `.types`, `.mini-track`, `.formfoot` | Form altı: ikincil solda, birincil sağda |
| Mobil | `.m`, `.m-top`, `.m-tabs`, `.m-pill`, `.m-banner`, `.m-card`, `.m-tabbar`, `.m-badge`, `.fab`, `.m-scroll`, `.m-actions` | 390 × 844 çizilir |

İkinci turda eklenenler (`ux.css` sonundaki "İkinci tur" bloğu):

| Bileşen | Sınıflar | Not |
|---|---|---|
| Sayfa başlığı | `.page-head`, `.page-head-titles`, `.page-body`, `.proj-tile-lg`, `.subtabs` | Bölüm dışı sayfalar: proje ayarları, organizasyon |
| Yuvalar | `.slot-snav`, `.snav-bare`, `.snav-label`, `.m-slot`, `.stage` | Ortak menü bileşenleri ve katmanlı sayfalar için |
| Kart ve ayar satırı | `.card`, `.card-head`, `.card-body`, `.srow`, `.srow-text`, `.srow-ctl`, `.note`, `.count` | Bir ayar = bir satır: solda ne olduğu, sağda denetimi |
| Veri tablosu | `.dtable` (`.c`, `.r`, `td.name`, `tr.is-selected`, `tr.is-me`, `tr.is-off`) | Ayar ve liste tabloları |
| Form | `.form-grid`, `.field`, `.field-label`, `.field-help`, `.input`, `.select-wrap` + `.select`, `.textarea`, `.check-row`, `.drop` | Etiket alanın üstünde; mobilde alan yazısı 16 px |
| Seçim | `.choices`, `.choice` (`.is-on`), `.choice-body`, `.pills`, `.pill` (`.is-on`), `.switch` + `.switch-track` | Gerçek `input` öğeleriyle |
| Ölçer | `.meter` (`.meter-warn`, `.meter-full`), `.meter-cap` | Hesap kullanımı; dikey çizgi hesabın sınırı |
| Katman | `.scrim`, `.overlay`, `.dialog`, `.dialog-head/-body/-foot`, `.palette`, `.palette-*`, `.pop`, `.menu-item`, `.menu-sep`, `.menu-label` | Pencere, komut paleti, açılır menü |
| Pano, sütun | `.kanban`, `.kcol`, `.kcol-head`, `.kcard` (`.is-me`), `.kcard-foot` | Dört faz sütunu |
| Kütüphane | `.lib`, `.lib-filter`, `.lib-main`, `.lib-preview`, `.frow`, `.frow-head`, `.ficon`, `.thumbs`, `.thumb` | Dosya listesi ve önizleme |
| Sürüm, kayıt | `.stepper-7`, `.step-now`, `.log`, `.log-line`, `.log-time`, `.live` | Sürüm izi, canlı çalışma kaydı |
| Sihirbaz | `.wiz`, `.wiz-steps`, `.wiz-step` (`.is-done`, `.is-active`), `.wiz-num`, `.wiz-main` | Alt satır: geri ve kaydet solda, birincil sağda, tek satır |
| Proje kartı | `.projects`, `.pcard` (`.is-current`), `.pcard-stats`, `.dt.is-off` | Kapalı bölüm sönük karo |
| Mobil ekler | `.m-list`, `.m-row`, `.m-section` | Liste satırı 56 px |
| Sayfa haritası | `.sm-grid`, `.sm-col`, `.sm-link`, `.sm-later` | Tuvalin giriş haritası |

Ortak menüler tuvalde bileşen olarak durur: kenar menü, organizasyon menüsü, bölüm başlığı,
bölüm ayar menüsü, proje ayar menüsü, mobil alt çubuk.

## Ekranlar

Tuvalde çizilen sayfalar (örnek içerik yalnız tuvalde):

- **Yazılım:** Gelen işler · İş isteği aç (pencere) · İş sayfası ve cihaz testi kapısı · Sürüm
  sayfası ve yayın kapısı · Pano (hat ve sütun) · Yol haritası · Kütüphane · Ajanlar · Ajan
  sayfası (canlı çalışma, çalışmalar, kullanım).
- **Yazılım › Ayarlar:** Süreç ve kapılar · Gelen iş kuralları · Rutinler · Ajan şablonları ·
  Çalışma sınırları · Bildirimler.
- **Kabuk:** komut paleti (⌘K), proje seçici, hesap menüsü, canlı çalışmalar.
- **Proje ayarları:** Genel ve uygulamalar · Bölümler · Kişiler ve yetkiler · Bağlantılar ·
  Kurallar ve bilgi · Kayıt.
- **Organizasyon:** Projeler (bütün projelerde sizi bekleyenler) · Yeni proje (şablondan
  sihirbaz) · Kişiler · Hesaplar ve cihazlar · Şablonlar · Kurallar ve bilgi · Ayarlar.
- **Mobil:** gelen işler, iş ve onay, iş isteği, pano, yol haritası, kütüphane, ajanlar, ajan ve
  canlı çalışma, bölümler, daha fazla.

Gelen işler: bölüme açılan işler, kaynağı, akışı, bağları ve bölüm başının dağıtım planı. Pano
hat görünümünde satırlar işler, sütunlar 10 aşamadır; sütun görünümü aynı işleri dört fazda
gösterir. İş ve sürüm sayfalarındaki kapı kartı istediği kanıtları listeler; kanıt eksikken onay
düğmesi açılmaz.

### Bugünkü ekranların karşılığı (öneri)

Bugünkü arayüzün 132 sayfası (eklenti sayfaları dahil) tuvalde görüntüleriyle duruyor. Öneri:
4 kalır, 84 değişir ve yeni yerine taşınır, 14 kalkar, 30 sonraki oturumlarda çizilir. Karar
sahibindir; tuvaldeki yorumlarla kesinleşir.

| Bugünkü sayfa | Öneri | Yeni yeri |
|---|---|---|
| Gösterge paneli | Sonraki oturum | Yönetim paneli › Genel bakış |
| Canlı çalışmalar | Değişir | Kabuk › Canlı çalışmalar; ajan sayfası |
| Gelen kutusu (beş görünüm) | Değişir | Bölümün Gelen işler'i; engelliler Pano'da |
| Katılım istekleri, üyeler, kurulum erişimi | Değişir | Proje ayarları › Kişiler ve yetkiler; Organizasyon › Kişiler |
| Arama | Değişir | Komut paleti (⌘K) |
| Şirketler | Değişir | Organizasyon › Projeler |
| Profil, davet sayfası, asistan cihaz kodu | Kalır | Aynı akış, yeni görünüm |
| İlk kurulum, içe ve dışa aktarma | Değişir | Organizasyon › Yeni proje ve Şablonlar |
| Tasarım rehberi | Kalkar | Bu klasör ve tuvaldeki bileşenler |
| Görevler (liste ve pano), görev sayfası | Değişir | Bölüm › Pano (hat, sütun); İş sayfası |
| Sohbetler | Değişir | Ajan sayfası › Ajana yaz |
| Hedefler | Değişir | Yol haritası öğesi |
| Çıktılar, ajanların işleri | Değişir | Bölüm › Kütüphane |
| Vakalar, durum kartları, toplantı odası | Kalkar | Karşılığı yok ya da Genel bakış |
| Ajanlar ve şema | Değişir | Bölüm › Ajanlar; Proje ayarları › Bölümler |
| Ajan sayfasının sekmeleri | Değişir | Ajan sayfası (Genel, Çalışmalar, Tanım, Kullanım) ve Ajan şablonları |
| Projeler | Değişir | Proje ayarları › Uygulamalar ve bileşenler |
| Çalışma alanları | Kalkar | Ajan çalışmasının ayrıntısında |
| Rutinler ve sekmeleri | Değişir | Bölüm › Ayarlar › Rutinler, tek panel |
| Onaylar | Değişir | İş ve sürüm kapıları; toplu liste Yönetim › Kararlar |
| Denetim: etkinlik, çalışmalar | Değişir | Proje ayarları › Kayıt; Ajan sayfası › Çalışmalar |
| Denetim: maliyet ve bütçe | Sonraki oturum | Finans; kullanım Çalışma sınırları'nda |
| Denetim: yorumlar, zaman çizelgesi | Kalkar | İş etkinliği ve Kayıt yeterli |
| Uygulamalar, bağlantılar, gizli anahtarlar | Değişir | Proje ayarları › Bağlantılar |
| Ağ geçitleri, gelişmiş kurulum, erişim profili, deneysel | Kalkar | Gerekirse Organizasyon › Ayarlar (gelişmiş) |
| Beceriler | Değişir | Organizasyon › Şablonlar; Ajan şablonları |
| Şirket ayarları | Değişir | Proje ayarları › Genel ve uygulamalar |
| Ortamlar, adaptörler, hesaplar, cihazlar | Değişir | Organizasyon › Hesaplar ve cihazlar |
| Eklenti yöneticisi ve eklenti ayarları | Değişir | Organizasyon › Ayarlar › Eklentiler |
| Mac cihaz eklentisinin sayfası | Değişir | Organizasyon › Hesaplar ve cihazlar |
| Yol haritası eklentisi | Kalkar | Bölüm yol haritası |
| Çalışma alanı farkı eklentisi | Değişir | İş sayfası › Değişiklikler |
| Odalar, bina | Değişir | Dört bölüm; özet Genel bakış'ta |
| Karar merkezi, karar kuyruğu, talepler | Sonraki oturum | Yönetim paneli › Kararlar, Talepler |
| Kararlarım | Değişir | Organizasyon › Projeler › Sizi bekleyenler |
| Finans sayfaları | Sonraki oturum | Finans bölümü |
| Yol haritası, sürüm öğesi, sürüm geçmişi | Değişir | Bölüm yol haritası; Sürüm sayfası |
| Kampanya öğesi, kreatif hattı, ürün tasarımları | Sonraki oturum | Pazarlama ve Kreatif bölümleri |

Süreç önerisi: Talep → Tanım → Tasarım → Geliştirme → Kod incelemesi → Otomatik test →
Cihaz testi → Sürüm adayı → Yayın → İzleme. İnsan onayı Cihaz testi ve Yayın kapılarında.
İş türü aşama atlar: hata düzeltmesi Tasarım'ı; sunucu ve panel işi Tasarım, Cihaz testi ve
Sürüm adayı'nı; mağaza işi ayrıca Otomatik test'i.

## Diğer bölümler

- Sıra: Finans ve Pazarlama → Yönetim paneli → Kreatif. Her biri ayrı oturumda, kendi tuvalinde.
- Kabuk (kenar menü, bölüm başlığı) ve `ux.css` aynen kullanılır.
- Yeni parça gerekirse önce `ux.css`'e ve bu belgeye yeni sınıf olarak eklenir. Var olan sınıfın
  görünüşü bölüm oturumunda değiştirilmez; değişiklik önerisi bu belgede not olarak açılır.
- Repo herkese açık: proje, uygulama ve kişi adları buraya yazılmaz. Gerçek örnek içerik
  yalnız özel tuvalde durur.

## Açık işler

- Koyu tema (Paperclip'in koyu palet önerisinden).
- Eklenti yönetiminin yeri (öneri: Organizasyon › Ayarlar) ve eklenti sayfalarının yeni kabukta
  nasıl görüneceği.
- Kodlama: belirteçler `ui/src/index.css`'e, bileşenler React bileşenlerine; mevcut
  `DesignPageShell` ve `DesignSidebar` yeniden kullanılır.
