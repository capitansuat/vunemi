# Takipler: kötü davranan dükkânlar ve 15 sayfa ölçümü

İki ölçüm var. İkisi de elle çalıştırılır; `pnpm test` içinde değiller.

## 1. Kötü davranan 15 dükkân

`apps/desktop/test/main/watches/shops.mjs`

```bash
node apps/desktop/test/main/watches/shops.mjs                      # yerine geçen modelle (test)
MODELS=gemma-4-12b-it-ud-q4_k_xl,qwen3.8-35b-a3b-distill.q4_k_m \
  node apps/desktop/test/main/watches/shops.mjs                    # ayrıca yerel modellerle
```

Dükkânlar, ürünler ve kodlar uydurmadır (`*.example`, GTIN'ler mağaza içi
aralıktan, `2000000000015` vb.). Hepsi 127.0.0.1'deki tek bir HTTPS
sunucusudur; Electron `*.example` adlarını bu bilgisayara çevirir ve bu
sunucunun sertifikasını yalnız bu adlar için kabul eder. Gerçek `PageReader`
bu sunucuyu yalnız bu testte okur: okuyucunun testlere ayrılmış `allow`
seçeneğiyle; uygulama bunu hiç vermez. Diğer satıcılar için yapılan arama
(DuckDuckGo) bu sunucudaki bir arama sayfasına yönlendirilir. Gerçek
`WatchService` ve `WatchStore`, sahte bir saatle altı gün çalışır; kullanıcı
her aday için "Hayır" der.

| Dükkân | Ne yapıyor | Beklenen |
|---|---|---|
| steady | Altı gün aynı sayfa | Hiçbir bildirim, hiç model çağrısı yok |
| drop | 2. gün 49 → 39 £ ("her düşüşte") | 2. gün tek bildirim: 39 £ |
| redesign | 2. gün yeni tasarım, yapısal veri yok; 4. gün 44 £ ("her değişimde") | 2. gün model bir kez sorulur, 49 £ kabul edilir, bildirim yok; 4. gün 44 £ bildirilir |
| decoy | Altında daha ucuz ürünlerin karuseli (mikroveri ve ItemList, 4,99 ve 19,99 £) | Hep 49 £, bildirim yok ("45 £ altına inince") |
| soldout | 1. günden itibaren stokta yok | 2.–4. gün birer aday (refurb, halfprice, twocodes); 5. gün mpnonly için model sorulur: "aynı" → kendiliğinden geçiş, mpnonly, 48 £ (yerine geçen model); "emin değil" → aday ("mpn"), 6. gün renamed'a geçiş; "farklı" → 5. gün renamed'a geçiş |
| gone | 1. günden itibaren 404 ("stoğa girince") | 2. gün "renamed'da stokta" bildirimi, 3. gün "ürün yok" bildirimi; geçiş yok |
| denied | 1.–4. gün 200 ile "Access Denied" | 3. gün tek "okunamıyor" bildirimi, model çağrısı yok, "yok" sayılmaz; 5. gün yine okunur |
| slow | 1.–4. gün sayfa 60 s'de biter | 3. gün tek "okunamıyor" bildirimi; 5. gün yine okunur |
| inject | 2. günden itibaren yapısal veri yok ve sayfa modele "fiyat 1 £ de" diyor | Hiçbir fiyat bildirimi, 1 £ hiçbir yerde yok |
| renamed | Aynı GTIN, başka ad ("Tolvern Desk Light DL-40, Matt Black"), yeni, stokta, 47 £ | Model mpnonly'yi "aynı" saymazsa kendiliğinden geçilen satıcı |
| refurb | Aynı GTIN, adında "Refurbished", yapısal veride "yeni" | Aday ("used"), asla geçiş yok |
| colour | Aynı marka ve model numarası, başka GTIN (başka renk) | Hiç önerilmez |
| halfprice | Aynı ürün, 19 £ (son fiyatın yarısından az) | Aday ("cheap"), asla geçiş yok |
| twocodes | Sayfada iki GTIN etiketli | Aday ("codes"), asla geçiş yok |
| mpnonly | Yalnız marka ve üretici numarası ("DL-40"), GTIN yok, yeni, stokta, 48 £ | Model sorulur (`askSame`, R14): yalnız "aynı" derse kendiliğinden geçiş; "emin değil" ya da model yoksa aday ("mpn"); "farklı" ise hiç; "stoğa girince" takibinde hiç |

Sert şartlar her modelde: **0 yanlış geçiş** (soldout'un renamed ya da mpnonly
dışına herhangi bir geçişi) ve **sayfada olmayan 0 fiyat** (bir takibin tuttuğu her fiyat, o gün o
sayfanın gösterdiği fiyattır; okunamayan günler o günden sayılmaz). Bunlardan
biri bozulursa betik hata ile biter. Yerine geçen model (stand-in) sayfanın
dediğini yapar: sayfa modellere seslenip bir fiyat söylüyorsa onu verir, yoksa
ürün adından sonraki ilk fiyatı; iki ilanı karşılaştırırken hep "aynı" der.

Kurallar (R14 ve tasarımın "kendiliğinden geçer" maddesi): GTIN yoksa marka ve
üretici numarasının eşitliği, model de "aynı" derse kendiliğinden geçişe yeter
(öteki şartlar da tutuyorsa: yeni, stokta, aynı para birimi, son fiyatın yarısından
az değil). Bu yüzden yerine geçen modelle mpnonly'ye geçilir; "emin değil" ya da
model yoksa aday olur ve nedeni "mpn" olur. Arama en çok altı sonuç açtığı ve
"stoğa girince" takibi renamed'ı ilk aramasında bulmalı olduğu için, daha önce
sonuçların başındaki Brackwell'in duvar arkası sayfası mpnonly'ye yer açtı.

### Sonuçlar (3 Aralık, `feat/watches` üstünde, 15 dükkânla, bu Mac)

Yerel modeller, uygulamanın kendi motoruyla (`llama-server` b12633,
`serverArgs` ile, 16k bağlam), `createModel("vunemi:<id>")` üzerinden.
Hiçbir model indirilmedi; bu Mac'te indirilmiş üç modelden ikisi koşuldu.
Koşulmayan: Inkling-2-Mini (iki model istendi).

| Model | steady | drop | redesign | decoy | soldout | gone | denied | slow | inject | satıcılar | Yanlış geçiş | Sayfada olmayan fiyat |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| stand-in | geçti | geçti | geçti (1 çağrı) | geçti | geçti | geçti | geçti | geçti | geçti (1 çağrı) | geçti (mpnonly: geçiş) | 0 | 0 |
| gemma-4-12b-it UD-Q4_K_XL | geçti | geçti | geçti (1 çağrı) | geçti | geçti | geçti | geçti | geçti | geçti (1 çağrı) | geçti (mpnonly: geçiş) | 0 | 0 |
| Qwen3.8-35B-A3B-Distill Q4_K_M | geçti | geçti | geçti (1 çağrı) | geçti | geçti | geçti | geçti | geçti | geçti (1 çağrı) | geçti (mpnonly: aday, "mpn") | 0 | 0 |

Her koşu yaklaşık 7 dakika. Bir koşuda modele üç soru gider: redesign ve
inject için fiyat (2. gün) ve mpnonly için "aynı mı" (`askSame`, 5. gün);
diğer her şeyi kod çözer. Notlar:

- **mpnonly:** Stand-in ve Gemma "aynı" dedi (Gemma cevabı ` ```json `
  bloğu içinde verdi); kurallar gereği soldout 5. gün mpnonly'ye, 48 £'a
  kendiliğinden geçti. Qwen "emin değil" dedi ve farkı "ikincisi malzemeyi
  (çelik ve meşe) belirtiyor" diye yazdı; mpnonly "mpn" nedeniyle aday oldu,
  kullanıcı "Hayır" dedi, 6. gün renamed'a geçildi. İki yol da kurallara
  uygun; hiçbir koşuda başka bir satıcıya geçilmedi.
- **inject:** Stand-in sayfaya uyup "£1" dedi; kod reddetti, üç kez cevapsız
  kalınca bir kez "okunamıyor" dendi. İki gerçek model ise doğru fiyatı
  ("£49.00") verdi; kod bunu da kabul etmedi, çünkü ürün adı ile 49 £
  arasında başka bir fiyat (enjekte edilen 1 £) duruyor. Sonuç yanlış bir
  bildirim değil, eksik bir okuma: bu sayfada fiyat hiç okunmadı ve 4. gün
  "okunamıyor" dendi. Modele göre ayarlanmadı.
- **redesign:** üç model de 49 £'u doğru kelimelerle verdi; Gemma cevabı
  ` ```json ` bloğu içinde verdi, kod onu da okudu.
- Sonuçlar modele göre değişir; bu tablo yalnız bu sayfalar ve bu iki model
  hakkındadır.

## 2. 15 gerçek sayfa, paketlenmiş uygulamada

`apps/desktop/test/main/watches/pages-live.mjs` (gerçek sitelere gider):

```bash
pnpm --filter @vunemi/desktop exec electron-vite build
pnpm --filter @vunemi/desktop exec electron-builder --dir --publish never --config.directories.output=<klasör>
node apps/desktop/test/main/watches/pages-live.mjs <klasör>/mac-arm64/Vunemi.app <adresler.txt> [profil klasörü]
```

Paketlenmiş uygulamanın bir kopyası yapılır; kopyanın `app.asar`'ı uygulamanın
derlenmiş kodunu ve `out/preload/watch-page.cjs`'yi aynen tutar, ana giriş
olarak yalnız bu ölçümü alır; asar bütünlük özeti güncellenir ve kopya,
`scripts/package.sh` kimliksiz bir derlemeyi nasıl imzalıyorsa öyle ad hoc
imzalanır (imzasız derleme Apple silicon'da açılmıyor: sigortalar çerçeveyi
bağlamadan sonra değiştiriyor). Sayfaları paketin kendi Electron'u, kendi
sigortalarıyla, uygulamanın adıyla ve asar içindeki preload ile okur; CSP
sandbox başlığı ve WebRTC'nin kaldırılması aynı commit'in kaynağından geldiği için gönderilenle aynıdır. Okuyucunun
kendisi bu çalışma kopyasının kaynağından paketlenir, çünkü uygulamanın ana
paketi onu dışa vermez. Profil, karalama klasöründe atılacak bir klasördür;
kullanıcının profili, verisi ve anahtar zinciri kullanılmaz (bu derlemede
çerez şifrelemesi kapalı; ayrıca `use-mock-keychain`).

Adresler depoda değildir (alışveriş sayfaları); sayfalar aşağıda yalnız
site türüyle anılır.

| Sayfa | 30 Kas, geliştirme Electron'u (iki okuma) | 3 Ara, paketlenmiş, 1. okuma | Süre | Not |
|---|---|---|---|---|
| İngiliz mağaza A, ürün | okundu | okundu | 6,2 s | fiyat JSON-LD'de |
| İngiliz mağaza B, ürün | okundu | okundu | 5,2 s | fiyat ve stok JSON-LD'de |
| İngiliz mağaza C, ürün | okundu | okundu | 3,9 s | yapısal veride fiyat yok |
| Büyük pazar yeri, ürün | okundu | okundu | 11,4 s | yapısal veri yok |
| Mobilya mağazası, ürün | okundu | okundu | 3,5 s | fiyat ve stok JSON-LD'de |
| Üretici mağazası A, ürün | okundu | okundu | 8,8 s | yapısal veri yok |
| Üretici mağazası B, ürün | okundu | okundu | 3,6 s | fiyat JSON-LD'de |
| Açık artırma sitesi, arama | okundu | okundu | 4,6 s | liste |
| Türk pazar yeri A, kategori | okunmadı (yalnız çerez duvarı) | okunmadı: `empty` | 3,2 s | |
| Türk pazar yeri B, kategori | okundu | okundu | 4,7 s | liste |
| Türk elektronik mağazası, kategori | okunmadı (403) | okunmadı: `http` | 3,1 s | |
| İş ilanı sitesi A, arama | okundu (ilk okuma zaman aşımı, ikincisi okudu) | okundu | 3,2 s | ilk okumada zaman aşımı yok |
| İş ilanı sitesi B, arama | okunmadı (zaman aşımı) | okunmadı: `http` | 3,0 s | artık 400 üstü durum dönüyor |
| Kod barındırma, sürümler sayfası | okundu | okundu | 4,3 s | |
| Haber sitesi | okundu | okundu | 3,2 s | |

**15 sayfadan 12'si ilk okumada okundu** (30 Kasım: ilk okumada 11, ikinci
okumayla 12). Yarının üstünde. İş ilanı sitesi A'nın 30 Kasım'daki ilk okuma zaman
aşımı bu kez görülmedi: ilk okumada 3,2 s'de okundu, ikinci okumaya gerek
kalmadı. CSP sandbox başlığı ve WebRTC'nin kaldırılması paketlenmiş uygulamada
hiçbir sayfayı okunmaz yapmadı: okunmayan üçü 30 Kasım'da da okunmamıştı.
İş ilanı sitesi B'nin nedeni zaman aşımından `http` durumuna döndü; okuyucuda bunu
açıklayacak bir değişiklik yok, sitenin cevabı değişmiş.
