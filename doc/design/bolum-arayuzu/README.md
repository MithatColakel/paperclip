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

## Ekranlar: Yazılım (ilk tur)

1. **Gelen işler.** Bölüme açılan işler: başka bölümden gelen iş istekleri, talepler, insanların
   doğrudan istekleri, akış adımları. Seçili işin yanında kaynağı, akışı, bağları ve bölüm
   başının dağıtım planı.
2. **Pano, hat görünümü.** Satırlar işler, sütunlar 10 aşama. Kimde bekliyor, ne kadardır.
   İşler sürüme göre gruplanır. Sütun (kanban) görünümü ikinci seçenek.
3. **İş sayfası ve kapı.** Aşama izi, kapı kartı (kanıtlar, not, onayla / geri gönder / devret),
   tanım, etkinlik, özellikler ve bağlar.
4. **Yol haritası.** Uygulama ve bileşen kulvarları, bugün çizgisi, diğer bölümlerin bağlı
   öğeleri ve kritik yol uyarısı.
5. **Ajanlar.** Bölüm başı kartı, ajan kartları ve seçili ajanın tanımı.
6. **Ayarlar › Süreç ve kapılar.** 10 aşamanın sahibi, çıkış kanıtı ve insan onayı; iş türleri.
7. **Mobil.** Bölümün gelen işleri ve tek ekranda onay.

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
- Kütüphane sekmesi ve Pano'nun sütun görünümü.
- Kodlama: belirteçler `ui/src/index.css`'e, bileşenler React bileşenlerine; mevcut
  `DesignPageShell` ve `DesignSidebar` yeniden kullanılır.
