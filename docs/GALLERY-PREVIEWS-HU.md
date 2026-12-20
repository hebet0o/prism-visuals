# Galéria-előnézetek beállítása a Prism Visuals oldalán

Először a PocketBase méreteit állítsd be. Ez a legfontosabb gyorsítás, önmagában is működik. A Cloudflare Worker csak a nyilvános fotóknál ad további gyorsítótárat. A frontend kapcsolója alapállapotban ki van kapcsolva.

## 1. PocketBase

1. Nyisd meg az adminfelületet a https://api.prismvisuals.hu/_/ címen. A Collections menüben válaszd a pictures gyűjteményt, majd az Edit collection / fogaskerék gombot. Az image fájlmező beállításait nyisd le.
2. A Thumbs / Thumbnail sizes mezőben add hozzá az alábbi öt értéket külön elemekként, mindegyik után Enterrel. A meglévő méreteket hagyd meg, különösen a korábbi 0x800-at, ha már szerepel.

| Érték | Felhasználás |
| --- | --- |
| 200x200 | Admin képlista |
| 600x800 | Nyilvános borító, középre vágva |
| 600x0 | Kisebb rácsnézet, eredeti oldalarány |
| 1200x0 | Nagyobb vagy sűrűbb képpontú kijelző, eredeti oldalarány |
| 2048x0 | Nagyított nézet, eredeti oldalarány |

3. A Protected maradjon bekapcsolva. A Max file size maradjon a már beállított értéken. Mentsd a mezőt és a gyűjteményt. Az API Rules alatt ne tedd nyilvánossá a fájlokat. A projekt szabálya szerint anonim olvasás csak az isVisible = true && gallery.isVisible = true feltétellel lehetséges. Az admin- és ügyfélfeltételeket is tartsd meg. Ha ez nincs így, a Worker bevezetésével várj a jogosultságok javításáig.
4. A projekt gyökeréből futtasd a következő ellenőrzést Node.js alatt, telepített npm-függőségekkel.

    node scripts/check-live-previews.mjs

Az ellenőrzés egy nyilvános fotót használ, nem ír adatbázisrekordot. Öt OK sor az elvárt eredmény. A HTTP 200 önmagában kevés, mert a PocketBase sikertelen méretezésnél is küldheti az eredetit. Ha hiányzik egy méret, nézd meg, mentés után szerepel-e a Thumbs listában. JPEG kép esetén ellenőrizd a PocketBase naplóban a „Fallback to original” figyelmeztetéseket, a szabad lemezterületet és a tárhely írhatóságát. A projektben használt 0.23.4 verzió előnézeteihez JPEG, PNG vagy GIF forrást használj.

## 2. Cloudflare

A privát, tokenes fájlokhoz és az API-válaszokhoz ne használj Cache Everything szabályt. Az API és a Worker külön útvonalon működik. A meglévő PocketBase no-store fejléc marad.

1. Válaszd ki a prismvisuals.hu zónát. A DNS → Records oldalon az api rekord legyen Proxied (narancssárga felhő). Az eredeti IP-címet és a levelezési rekordokat ne módosítsd.
2. Caching → Cache Rules → Create rule. Névnek például „Prism API bypass”. Válaszd a Custom filter expression → Edit expression lehetőséget, majd illeszd be ezt.

    (http.host eq "api.prismvisuals.hu" and starts_with(http.request.uri.path, "/api/"))

3. Cache eligibility → Bypass cache → Deploy. Ha több szabály van, az API-ra vonatkozó bypass legyen az utolsó egyező cache-szabály. A /prism-preview/ útvonalra ne készíts külön Cache Everything vagy Edge TTL szabályt. Ha van általános kényszerített gyorsítótárazás, zárd ki belőle a teljes api.prismvisuals.hu hostot.
4. A Cloudflare fiókban Workers & Pages → Create application → Create Worker (Hello World). Névnek használhatod a prism-public-previews nevet. Deploy után Edit code. A szerkesztő teljes tartalmát cseréld a projekt cloudflare/public-previews.js fájljára, majd Deploy. ES module formátumú Worker, nem kell hozzá API-kulcs, jelszó, KV vagy R2.
5. A Worker alatt Settings → Domains & Routes → Add → Route. Zóna prismvisuals.hu, útvonal pontosan az alábbi, a csillaggal együtt.

    api.prismvisuals.hu/prism-preview/*

6. Add route. Ne rendeld a Workert a teljes API-hosthoz. A Worker csak ezen a saját útvonalon szolgál ki névtelen előnézeteket. A publikus workers.dev címre nincs szükség.
7. Ellenőrizd a valós útvonalat, mert a Cloudflare szerkesztő előnézetében a Cache API nem működik éles gyorsítótárként.

    node scripts/check-live-previews.mjs --edge

Öt OK után Worker 200 MISS majd Worker 200 HIT vagy azonnal HIT az elvárt eredmény. A mért fejléc az X-Prism-Cache. A CF-Cache-Status lehet DYNAMIC. 404-nél ellenőrizd a méreteket, a Worker útvonalát és a kép nyilvánosságát. 503-nál a Worker naplóját és az eredeti API elérhetőségét. Ha nincs HIT, a Vercel kapcsoló maradjon kikapcsolva.

## 3. Weboldal és Vercel

A frontend változásait a szokásos módon kell telepíteni. A PocketBase-hez nem kell új migráció vagy hook. A weboldal Cloudflare Worker nélkül is használja az új előnézeteket.

A sikeres Worker-teszt után Vercel → Prism projekt → Settings → Environment Variables → Add New. Név VITE_PUBLIC_PREVIEW_CACHE, érték true, környezet Production. Save után indíts új buildet a módosított forrásból (npm run build). A kapcsoló a build során kerül a kódba. A VITE_POCKETBASE_URL legyen https://api.prismvisuals.hu záró perjel nélkül, vagy maradjon az alapértelmezett érték. Visszaállításhoz állítsd a kapcsolót false értékre, majd indíts új buildet.

## 4. Használat és ellenőrzés

- Új feltöltés után a sikeresen mentett képekhez automatikusan indulnak az előnézeti kérések. A sikerüzenet bezárása után hagyd nyitva az adminlapot a számláló végéig. A böngésző egymás után küld HEAD kéréseket, a képfájlok tartalmát nem tölti le ehhez. 100 fotóhoz 500 kérés és akár 500 előnézeti fájl tartozik, ezért figyeld a szerver terhelését és lemezterületét.
- Korábbi galériáknál vagy megszakítás után az adminban a Galériák fülön nyisd meg a képek kezelését, majd kattints az Előnézetek előkészítése gombra. A már elkészült változatokat a PocketBase újrahasználja. A böngésző a számlálóban a kéréseket számolja. A szerver nem mindig teszi olvashatóvá a Content-Disposition fejlécet a böngészőben, így a pontos méretet a fenti Node-paranccsal ellenőrizd.
- Ha bezárod a lapot, az előkészítés leáll. A hiányzó előnézetek az első megnyitáskor is elkészülhetnek. A jelszavas galéria és az admin mindig közvetlen, tokenes PocketBase URL-eket használ. Az egyedi és ZIP-letöltések az eredeti képeket kérik.
- A nyilvános rácsban a böngésző választ a 600 és 1200 px között a rendelkezésre álló hely és a képernyő pixelsűrűsége alapján. A Worker hibájánál a weboldal közvetlen anonim PocketBase-kéréssel próbálkozik.
- Egy engedélyezett tesztfotóval ellenőrizd a visszavonást. A publikus galériában az F12 → Network nézetben másold ki egy /prism-preview/ URL-t, token nélkül. Rejtsd el a fotót és mentsd, majd privát ablakban nyisd meg újra ezt az URL-t. 404-et kell kapnod. Privát fotót ne tegyél közzé teszteléshez.

## Gyorsítótár és korlátok

A PocketBase szerverén a kész előnézetet minden jogosult látogató használhatja. A Cloudflare Worker legfeljebb egy órás másolatot tárol adatközpontonként. Találatkor is ellenőrzi a PocketBase-nél egy anonim HEAD kéréssel, hogy a fájl elérhető-e. A teljes képet így nem kell újra átküldeni az eredeti szerverről. Hibánál nem ad ki korábban eltett képet. Ha a szerver 401, 403 vagy 404 választ ad, az érintett adatközpontban kezdeményezi a kép négy változatának törlését. Ez nem azonnali globális fizikai ürítés. A többi helyen a másolat a lejáratig megmaradhat, de a következő kiszolgálás előtt ott is kötelező az ellenőrzés. A már letöltött fájlok nem vonhatók vissza.

A Worker opcionális. A Workers Free csomagnak napi kéréskorlátja van. A gyorsulás a látogatók helyétől, a fájlmérettől és a szervertől függ. A legnagyobb megtakarítást várhatóan a helyesen beállított PocketBase-előnézetek adják.

## Hivatalos források

- [PocketBase fájlok és méretek](https://pocketbase.io/docs/files-handling/)
- [PocketBase 0.23.4 fájlkiszolgálás](https://github.com/pocketbase/pocketbase/blob/v0.23.4/apis/file.go)
- [Cloudflare Cache Rules](https://developers.cloudflare.com/cache/how-to/cache-rules/create-dashboard/)
- [Cloudflare Worker útvonalak](https://developers.cloudflare.com/workers/configuration/routing/routes/)
- [Cloudflare Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/)
- [Worker csomagkorlátok](https://developers.cloudflare.com/workers/platform/limits/)
- [Vercel környezeti változók](https://vercel.com/docs/environment-variables/managing-environment-variables)
