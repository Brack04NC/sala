# Verifiche della consegna v12

Data: 28 ottobre 2026. Base: v11, commit `10c19743b3ad4bd53aaa4fbad6ef7a15e1f3c26b`.

## Correzioni e integrazioni

L'assegnazione confrontava prima il numero di tavoli fisici e poi i posti. Una composizione libera da 6 poteva quindi essere preferita al recupero di un tavolo da 4 o all'unione di due tavoli da 2. Ora la capienza utile ha precedenza; quando serve una disposizione più piccola, il motore prova a separare composizioni libere e conserva tutte le prenotazioni ancora necessarie. Ogni cambiamento fisico resta soggetto ad anteprima, approvazione e conferma. Se una disposizione più piccola non è lecita, resta possibile usare una risorsa maggiore: il motore non inventa o elimina tavoli.

La scelta esplicita dello stato passava dal salvataggio con assegnazione automatica: «Da assegnare» poteva tornare a «Confermata» e un cambio di stato poteva innescare un ridimensionamento non richiesto. La nuova azione di stato mantiene la scelta, preserva i dettagli già confermati e gestisce occupazione, conclusione e rilascio delle risorse. Una richiesta di stato incompatibile con un altro servizio attivo produce un messaggio, senza assegnazioni silenziose. L'accomodamento non sposta il cliente su un altro tavolo solo perché lo stesso tavolo ha un turno successivo già prenotato: quest'ultimo resta nel registro; la disponibilità effettiva continua a essere occupata fino a Concludi.

Nei moduli delle prenotazioni confermate sono bloccati persone, data, orario, durata, riassetto e tavolo. Restano disponibili stato, nome, preferenza e note. Per cambiare i dettagli si salva prima «Da assegnare» e si riapre il modulo. Questa scelta esplicita non apre automaticamente un'anteprima che farebbe sembrare nuovamente confermata la prenotazione. Il motore interno di pianificazione conserva le API di ricalcolo usate dalle regressioni precedenti; tutte le azioni dei moduli usano i nuovi controlli.

«Sblocca posizione» è indipendente dal blocco dei dettagli: consente spostamenti manuali anche durante un'occupazione, dell'intera composizione quando presente, conservando collisioni, ingombri e disponibilità. Il calcolo automatico continua a proteggere i tavoli occupati. Un nuovo accomodamento riattiva la protezione manuale predefinita.

In Impostazioni sono presenti inventario dei tavoli con bozza e anteprima in scala, campi facoltativi per sedie e dimensioni, aggiunta/modifica/rimozione, controlli su prenotazioni future e conservazione dello storico. Un tavolo non può essere rimosso mentre è occupato, bloccato o necessario a una prenotazione corrente/futura. La rimozione sicura da una composizione libera separa e ricolloca i componenti restanti. Il disegnatore viene riallineato all'inventario, evitando un errore temporaneo di rendering quando un tavolo viene rimosso.

Le bande SVG seguono la preferenza di posizione del tavolo, con blu per Lato finestre e viola per Sala interna. Ogni colore è configurabile da selettore o codice esadecimale e può essere disattivato. Il colore di fondo conserva il significato dello stato operativo. Le note non vuote delle prenotazioni del servizio compaiono come piccola icona sulla piantina, con testo accessibile; una composizione le mostra su tutti i componenti. Le note annullate, vuote o prive di assegnazione non generano un'icona.

## Test automatici

139 test superati: tutti i 109 della v11 e 30 nuovi in `tests/inventory-booking.test.ts`. Controllati:

- Priorità della capienza, separazione di un 4+2 e alternativa 2+2 rispetto a un tavolo da 6.
- Sequenza completa: 24 ospiti confermati, seconda composizione da 6 creata e annullata, nuova richiesta da 3 o da 4 assegnata a 4 posti, con inventario, prenotazione da 24 e geometria preservati.
- Protezioni di gruppi occupati, bloccati o necessari a prenotazioni successive; uso di una risorsa maggiore quando manca un'alternativa lecita.
- Ricerca limitata anche con più di 31 tavoli fisici, senza enumerazione tramite bitmask a 32 bit.
- Dimensioni automatiche e facoltative, capienze valide, rifiuto di misure fuori sala o insufficienti per le sedute.
- Aggiunta e rimozione atomiche, capacità di prenotazioni future, riferimenti dei ridimensionamenti, bozza superata o alterata, istantanee di tavoli rimossi e mancato riutilizzo dei loro codici.
- Tutti gli stati operativi, protezione dei dettagli confermati, modifica dopo riapertura, accomodamento con turno successivo e rifiuto di occupazioni simultanee.
- Sblocco manuale su singoli/composizioni, controlli geometrici ancora attivi, distinzione tra movimento manuale e automatico anche nell'anteprima, ripristino della protezione all'inizio di una nuova occupazione.
- Note di servizio, spazi bianchi, annullamenti, composizioni, futura prenotazione e passaggio della mezzanotte; colori di default, personalizzazioni e disattivazione delle bande.

Comandi: `npm test`, `npm run build` (controllo TypeScript incluso). Ambiente: Linux, Node.js 24.22.1 e npm 11.9.0. Nessuna nuova dipendenza applicativa. Le dipendenze e il lockfile restano quelli della v11.

## Prove eseguite nell'interfaccia

Origine locale dell'anteprima, distinta dal sito pubblicato, con dati dimostrativi:

- Modulo di una prenotazione confermata: persone e data disabilitate, stato modificabile; passaggio Confermata → Arrivata → Accomodata con tavolo conservato.
- Sblocco della posizione del tavolo occupato T1 e spostamento da tastiera di 1 cm: posizione aggiornata a 101/225 cm e prenotazione ancora accomodata.
- Aggiunta di T13, 4 posti e misure 1,20 × 0,80 m, salvataggio e ricaricamento con dati conservati. Rifiuto della rimozione del tavolo occupato T1; rimozione del nuovo T13 e salvataggio senza interrompere il disegnatore.
- Personalizzazione del blu via codice esadecimale e verifica del colore nel pattern SVG; disattivazione delle bande e verifica dell'assenza del relativo pattern. Icona di nota presente su T5 per l'anniversario demo.
- Stato «Da assegnare» mantenuto e modulo riaperto con campi nuovamente modificabili.
- Prova nel servizio successivo vuoto: gruppo da 24 con approvazione/conferma, seconda composizione da 6 con approvazione/conferma, annullamento del gruppo da 6, inserimento di 3 ospiti. L'anteprima ha separato T9+T10+T11 e unito T9+T10 da 4 posti; dopo la conferma il pannello mostra «4 posti in gruppo», T11 è libero e le note «Senza glutine» compaiono su T9 e T10.
- Vista impostazioni/gestione tavoli in un iframe da 390 × 844 px; nessun overflow orizzontale della pagina, moduli e navigazione disponibili. Non è un collaudo su dispositivo fisico.

Le prove non includono dati personali del browser dell'utente e non sono inserite nello ZIP. Il collaudo fisico completo di tutte le planimetrie possibili non è stato ripetuto: il calcolo resta una ricerca limitata, non una garanzia di ottimalità globale.

## Compatibilità e limiti

Stessa chiave localStorage e schema 1; nuovi campi opzionali per specifiche del tavolo, sblocco manuale, sospensione dell'assegnazione e colori. I salvataggi esistenti restano conservati e i colori predefiniti si applicano quando non sono ancora presenti preferenze.

I campi vuoti corrispondono a 2 posti, profondità 0,70 m e larghezza automatica (0,70 m per 1–2 posti, poi 0,50 m per ogni coppia arrotondata per eccesso). Valori dichiarati: 1–24 posti per tavolo e dimensioni 0,30–10 m, sempre subordinate ai confini e ai vincoli della sala. Limite dell'inventario: 60 tavoli fisici. Cambiare misure o posti di un tavolo ancora in una composizione richiede prima la separazione, quando consentita dalle prenotazioni.

Per ricalcolare una prenotazione già salvata in passato su una composizione sovradimensionata, salvarla come Da assegnare e usare Ottimizza sala. Le vecchie composizioni non vengono separate silenziosamente all'apertura del sito.

Non sono stati introdotti backend, ordini, account, endpoint QR, app mobile, sincronizzazione o nuove cache offline. Identità e accesso del sito esistente restano conservati; la v11 resta recuperabile nella cronologia e nel suo ZIP.
