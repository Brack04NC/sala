# Sala · Verifica tecnica del 6 dicembre 2026

**Revisione esaminata** `bbfda9100aec7ade52363fe681165af4369e475c`, uguale a `origin/main`. Il controllo ha riguardato il codice, la build locale di produzione, il sito pubblico su Sites e il DNS di `sala.doublen.it`. Le verifiche di scrittura sono state eseguite su archivi sintetici in profili Chromium isolati. [Commit GitHub](https://github.com/Brack04NC/sala/commit/bbfda9100aec7ade52363fe681165af4369e475c)

## Esito

| Perimetro | Esito | Evidenza |
|---|---|---|
| Sites pubblico | HTTPS funzionante, versione v15 | La pagina si apre in Chromium e il modulo prenotazione si apre e si chiude. Tutti e cinque i file serviti coincidono byte per byte con lo ZIP v15. [Sito pubblico](https://sala-osteria-borgo-b7k9.brack04nc.chatgpt.site/) · [Prova browser](live-browser.json) · [Confronto asset](hosting/sites-v15-assets.json) |
| Candidato locale | Correzioni richieste | Build riproducibile, suite principali verdi. Le prove mirate confermano difetti di integrità nell’importazione e nella gestione dei tavoli durante il servizio. |
| Dominio `sala.doublen.it` | Bloccato | Le interrogazioni DNS pubbliche A, AAAA e CNAME restituiscono `NXDOMAIN`. I nameserver del dominio principale sono di Aruba. Il nome `sala-demo.pages.dev` appartiene a un altro sito. [Prove HTTP e DNS](hosting/http-dns.json) |
| Uso con prenotazioni reali | **NO-GO** | Prima dell’uso operativo vanno chiusi i P1. Un servizio condiviso tra più operatori richiede anche un archivio condiviso, ruoli e recupero verificato. |

Per la demo aggiornata il rilascio resta **condizionato** alla chiusura dei P1 che incidono sui flussi da mostrare e alla verifica degli asset sul sito pubblico. Sul repository non risultano release o deployment GitHub associati al commit. Le impostazioni del progetto Sites e l’eventuale progetto Cloudflare Pages nel pannello del titolare restano da verificare.

## Applicazione e prove eseguite

Sala è una web app statica React, TypeScript e Vite. La planimetria mostra tavoli, prenotazioni e percorsi in SVG. Un Web Worker calcola le proposte di assegnazione. Le prenotazioni, gli allestimenti e lo storico sono salvati in `localStorage` per origine e profilo, con un lock per le schede. L’archivio può essere esportato o ripristinato come backup JSON. Il progetto Sites dichiara `dist/` come directory di pubblicazione. [README](../../../README.md) · [Hosting](../../../.openai/hosting.json) · [Archivio](../../../src/storage.ts)

| Controllo | Esito |
|---|---|
| Build da copia pulita del commit | Node 24.22.3 e Vite 6.4.6. `npm ci` dal lockfile e `npm run build` riusciti. I cinque file di output coincidono con la build del checkout. Vite segnala un bundle principale di poco superiore a 500 kB. [Log build](clean-build.txt) · [Hash degli asset](build-assets.jsonl) |
| Suite Node | 265 passati in `Europe/Rome` e 265 in `America/Los_Angeles`. Coperti intervalli e riassetto, inventario, tavolate, sedute, planimetrie, calendario, migrazioni e compatibilità dei backup. [Roma](unit-rome.txt) · [Los Angeles](unit-los-angeles.txt) |
| Chromium 156 | 21 passati sulla build locale, inclusa l’importazione dello scenario da 76 coperti. Provati confronto e ritocchi da mobile, conferma e ricarica, bozza prenotazione, annullamento, quota dell’archivio del browser, inventario e riavvio del calcolo dopo errore. [Log Chromium](chromium.txt) |
| Prove mirate del motore | Otto casi ripetuti in entrambi i fusi. Le prove dei difetti confermano la riproduzione. La variante da 45 posti preserva il capotavola, i 50 cm di passaggio e le altre prenotazioni dopo conferma e rilettura. [Script](engine/verification.mjs) · [Esito Roma](engine/verification-rome.txt) · [Esito Los Angeles](engine/verification-los-angeles.txt) |
| Prove mirate dell’archivio | Sei casi di integrità nel dominio. Una riproduzione separata in Chromium conferma la sovrascrittura dopo importazione con bozza aperta. [Prove dominio](archivio/esito-dominio.txt) · [Prova Chromium](archivio/backup-bozza-browser.txt) |
| Navigazione, storico e planimetria | Sei viste raggiungibili a 320, 390 e 1280 px senza overflow della pagina. L’export CSV rispetta il filtro dello storico. L’editor rifiuta una stanza che esclude la colonna e il salvataggio valido preserva l’istantanea della fascia precedente. [Navigazione](ui/navigation-evidence.json) · [Storico](ui/history.json) · [Planimetria](ui/setup.json) |
| Scenario 76 coperti | Importazione e rilettura di cinque prenotazioni, con 64 coperti nel primo turno e 12 dopo il riassetto. I 76 coperti simultanei restano da verificare. [Log della prova](chromium.txt) |
| Avvisi sulle dipendenze | `npm audit` ha restituito zero avvisi sul lockfile, alla data della prova. [Esito npm](npm-audit.json) |

## Priorità di correzione

| ID · Priorità · Responsabile | Evidenza | Criterio di accettazione |
|---|---|---|
| SALA-01 · P1 · Engineering | Importando un backup con una bozza Impostazioni aperta si scrive il nuovo archivio prima della richiesta di ricarica. In Chromium, dopo aver annullato la ricarica e salvato la bozza, le 6 prenotazioni precedenti hanno sostituito l’archivio importato, che ne conteneva 0. [Importazione](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/ArchiveUI.tsx#L301) · [Ricarica](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/main.tsx#L1463) · [Riproduzione](archivio/backup-bozza-browser.txt) | Gestire le bozze prima del ripristino o aggiornare lo stato attivo in modo coerente con quello persistito. Verificare annullamento, conferma e scrittura successiva. |
| SALA-14 · P1 · Engineering | Un gruppo delle 22:30 può essere registrato come accomodato alle 00:15 dopo che la tavolata è stata smontata. I due tavoli risultano occupati e la capienza della loro composizione nella fascia effettiva è zero. [Flusso di accomodamento](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/bookingWorkflow.ts#L85) · [Prova dominio](engine/verification-rome.txt) | Alla prima seduta con ritardo, convalidare l’allestimento della fascia effettiva. Preservare i tavoli realmente occupati per i servizi già iniziati. |
| SALA-15 · P1 · Engineering | Il movimento libero conserva un passaggio da 32 cm su 50 impostati. Nel disegnatore è stata salvata anche una parete che interrompe il percorso dall’unica porta. Una prova separata ha confermato il rischio in inventario, con 52 cm su 60, conservati dopo backup e rilettura. [Modifica sala](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/engine.ts#L1559) · [Inventario](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/inventory.ts#L155) · [Prova dominio](engine/verification-rome.txt) | Usare i vincoli configurati nei salvataggi operativi e all’accomodamento. Indicare il passaggio insufficiente e mantenere il layout valido quando la modifica viene rifiutata. |
| SALA-16 · P2 · Engineering | «Trova disposizioni» restituisce zero alternative con un solo tavolo libero bloccato in posizione. Il salvataggio diretto assegna correttamente lo stesso tavolo. [Ricerca alternative](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/engine.ts#L882) · [Prova dominio](engine/verification-rome.txt) | Consentire l’assegnazione del tavolo bloccato quando la proposta lo lascia nella stessa posizione. |
| UX-06 · P2 · Engineering | La proposta modificata mostra sulla scheda Q1, 4 posti e 132 cm. La mappa e il riepilogo della stessa variante mostrano Q1 + Q2, 6 posti e 152 cm. La divergenza resta passando a un’altra variante e tornando indietro. [Scheda proposta](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/ProposalChoices.tsx#L58) · [Misure](ui/comparison.json) · [Scheda](ui/edited-proposal-card.png) · [Riepilogo](ui/edited-proposal-summary.png) | Allineare tavoli, capienza, passaggio e descrizione della forma allo stato della bozza, anche dopo aver cambiato selezione. |
| UX-07 · P2 · Engineering e UX | Nelle larghezze da 320 e 390 px entrambi i comandi che aprono la guida sono nascosti. [Stili](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/styles.css#L2272) · [Schermata](ui/390-no-guide.png) | Lasciare un accesso alla guida riconoscibile e utilizzabile da tastiera e touch su schermo stretto. |
| UX-08 · P3 · Engineering | Dopo aver scartato un codice colore errato, il valore valido torna nel form. Resta il messaggio di errore accanto alla conferma di salvataggio. [Impostazioni](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/Settings.tsx#L214) · [Evidenza](ui/settings.json) | Azzerare l’errore quando la bozza è scartata. |
| OPS-01 · P1 per la pubblicazione · Gestore hosting/DNS | Il sito Sites serve v15. Il dominio personalizzato non esiste nel DNS pubblico al momento del controllo. [Hash sito pubblico](hosting/sites-v15-assets.json) · [DNS](hosting/http-dns.json) | Pubblicare la build approvata sul progetto corretto, associare il dominio al target verificato e confrontare gli hash serviti in HTTPS. Conservare una versione utilizzabile per il rollback. |

### Riscontro con l’audit del 2 dicembre

- **Corretti nel caso verificato.** SALA-02 conserva gli orari dei record legacy quando si modifica una nota. SALA-05 seleziona un tavolo disponibile quando il servizio inizia in ritardo e rifiuta la seduta quando entrambi sono occupati. [Prove](engine/verification-rome.txt)
- **Ancora riproducibili.** SALA-01 riguarda l’importazione con bozza aperta. SALA-04 riattiva dallo storico una prenotazione con i suoi vecchi istanti di accomodamento e conclusione. SALA-06 coinvolge la validazione di una planimetria valida contro un allestimento storico. SALA-08 riguarda la correzione della fine effettiva dopo una conferma resa possibile da un rilascio anticipato. SALA-09 riguarda il posizionamento grafico del riassetto al cambio dell’ora. SALA-12 riguarda il download della copia di recupero non valida. [Audit precedente](../../../VERIFICA-COMPLETA-SALA.md) · [Prove motore](engine/verification-rome.txt) · [Prove archivio](archivio/esito-dominio.txt)
- **SALA-10 parziale.** Navigazione e ricarica ripristinano l’ingombro memorizzato. Alcuni salvataggi che richiamano `validateSavedLayouts` ricostruiscono le dimensioni in base alla sola rotazione e possono rifiutare un allestimento storico valido. [Proiezione](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/layouts.ts#L30) · [Validazione](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/engine.ts#L1656)
- Gli altri rilievi del rapporto precedente richiedono un retest dedicato per chiudere la relativa scheda.

## Accessibilità, prestazioni e limiti del rilascio

| Disciplina | Esito e prove |
|---|---|
| UX e accessibilità | Axe 4.11.1 eseguito su 16 combinazioni di vista e larghezza. Segnalazioni di contrasto in 14 campioni e una regione scorrevole nelle Statistiche su mobile. Il campione del dialogo di confronto supera le regole automatiche in entrambe le larghezze. La voce attiva del menu è indicata visivamente e manca di stato semantico. Restano da verificare lettori di schermo e dispositivi fisici. [Axe](axe.json) · [Menu](https://github.com/Brack04NC/sala/blob/bbfda9100aec7ade52363fe681165af4369e475c/src/main.tsx#L760) |
| Performance | Tre avvii a freddo per profilo in Chromium locale. LCP mediano 268 ms a desktop e 1,44 s con CPU 4× e 1,6 Mbps su mobile emulato. Spostamento di layout campionato all’avvio 0,044 a desktop e 0,138 a mobile. Bundle principale 502.470 byte e 157.653 byte gzip. INP e metriche di utilizzo reale restano da misurare. [Campioni](local-web-metrics.json) · [Asset](build-assets.jsonl) |
| SEO e presentazione | HTML in italiano con titolo e descrizione, favicon e asset locali. La build non contiene canonical, metadati social, sitemap o direttiva `noindex` specifica. La strategia di visibilità dipende dall’uso commerciale previsto per il dominio definitivo. [HTML](../../../index.html) · [Campioni](local-web-metrics.json) |
| Sicurezza tecnica di base | Inventario delle dipendenze e verifiche difensive su backup, stato locale e sessione. In sei avvii locali nessuna richiesta osservata verso altre origini e nessun cookie rilevato all’avvio. L’archivio e le esportazioni restano leggibili nel profilo e nei file. [Audit npm](npm-audit.json) · [Storage](../../../src/storage.ts) · [Campioni](local-web-metrics.json) |
| Legal e approvazione operativa | Fuori dal collaudo funzionale. Uso dei dati reali, accessi, conservazione, recupero e attribuzione delle modifiche richiedono valutazione del titolare e degli specialisti. |

La build è una web app da browser, priva di manifest e service worker. Installabilità e avvio offline restano fuori dalle prove eseguite.

## Ordine di lavoro

1. **Engineering.** Correggere ripristino con bozza aperta, accomodamento nella fascia effettiva e convalida dei passaggi sui salvataggi. Integrare i casi riprodotti nella suite prima di un nuovo collaudo.
2. **Engineering e UX.** Allineare le schede alle bozze, mantenere la guida raggiungibile da mobile e ridurre i problemi di contrasto nei flussi operativi. Ripetere confronto e conferma con tastiera e touch.
3. **Gestore hosting.** Pubblicare lo SHA approvato tramite Sites oppure il progetto Pages verificato in base alla destinazione scelta. Per il sottodominio verificare il target effettivo prima di configurare il CNAME Aruba. Controllare HTTPS, asset, navigazione e rollback sul sito di destinazione.

## Coordinamento e fonti

DoubleN Project Manager ha fornito le procedure di orchestrazione, audit tecnico e decisione di rilascio. DoubleN Software Engineering & AI Agents ha fornito le procedure di onboarding, revisione del codice, regressione e handoff. Le verifiche parallele distinte hanno coperto motore, archivio, interfaccia e rilascio. I riferimenti condivisi non esposti dal provider sono stati sostituiti dai collegamenti alle prove in questo rapporto.

Fonti del 6 dicembre 2026, tassonomia priorità P1 alta, P2 media, P3 bassa. Prove pubbliche del sito tra le 13:47 e le 13:48, ora italiana. Build e prove locali svolte nel workspace cloud con Node 24.22.3 e Chromium 156.0.8078.79. [Audit precedente](../../../VERIFICA-COMPLETA-SALA.md) · [Prove HTTP e DNS](hosting/http-dns.json) · [Prova browser pubblico](live-browser.json)


## Ripetere le verifiche mirate

Dalla radice del repository, con le dipendenze installate. La prova in browser usa Chromium in un profilo isolato con un server su loopback. Su Linux rileva `/usr/bin/chromium`. Impostare `CHROMIUM_PATH` per usare un altro eseguibile.

```sh
TZ=Europe/Rome node --import tsx --test --test-isolation=none docs/verifiche/2026-12-06/engine/verification.mjs
TZ=Europe/Rome node --import tsx docs/verifiche/2026-12-06/archivio/verifiche-dominio.mjs
node --import tsx docs/verifiche/2026-12-06/archivio/backup-bozza-browser.mjs
```

Le verifiche dei difetti dimostrano la riproduzione del problema sulla revisione esaminata. Le immagini e i dati d’interfaccia includono solo le prenotazioni fittizie della demo e le fixture di collaudo.
