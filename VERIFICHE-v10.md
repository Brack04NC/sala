# Verifiche della consegna v10

Data: 28 ottobre 2026. Base: versione 9 pubblicata, commit `058ff445205e36ece2878888db581e19142021ac`.

## Cause e correzioni

Il contatore usava lo stato operativo anche quando la piantina mostrava una proposta con altre assegnazioni. Ora usa la stessa disposizione visualizzata e distingue tavoli fisici, singoli e composizioni libere. Le prenotazioni appena aggiunte o spostate nel servizio portano la vista all'orario interessato.

T1 e T5 erano collegati a due prenotazioni dimostrative già inizializzate come accomodate: l'occupazione senza conclusione poteva estendersi ai giorni successivi, mentre le relative prenotazioni non comparivano nell'elenco del giorno corrente. La nuova demo le inizializza come confermate. Una migrazione limitata ai due esempi originali immutati corregge i salvataggi precedenti senza cancellare dati. Il momento di un'occupazione esplicita viene registrato con `seatedAt`; i servizi realmente aperti restano protetti e vengono mostrati nei dettagli del tavolo anche quando provengono da un altro giorno.

La ricerca delle nuove composizioni non poteva riposizionare altre composizioni vuote che ostacolavano il nuovo gruppo. Ora può trasferirle e ruotarle come unità rigide, conservandone capienza e prenotazioni. Occupazioni, riassetti e blocchi espliciti restano protetti. Quando lo spazio locale non basta, cerca una disposizione complessiva entro un limite temporale. Le operazioni di rotazione vengono indicate nell'anteprima e restano soggette ad approvazione e conferma.

I controlli sulle composizioni includevano anche prenotazioni già trascorse, imponendo al nuovo allestimento conflitti geometrici retroattivi. Ora vengono conservati i dati storici, mentre l'allestimento è validato sugli intervalli ancora attivi o successivi. Le occupazioni effettive non concluse non vengono ignorate.

## Verifiche automatiche

82 test: 69 precedenti e 13 nuovi in `tests/availability.test.ts`. Sono stati verificati:

- Due gruppi simultanei da 2, 4, 6, 8, 9 e 12 persone, anche con lo stesso nome: risorse distinte e nessuna doppia assegnazione.
- Inserimento del secondo gruppo prima o dopo la conferma del primo; rilascio esatto dei tavoli cancellando una richiesta.
- Coerenza fra disponibilità della proposta e sala applicata, comprese le composizioni libere.
- T1/T5 nella nuova demo e in una sala senza prenotazioni, anche nei giorni successivi.
- Migrazione dei vecchi esempi, caricamento/salvataggio e conservazione di prenotazioni personalizzate, esempi modificati e occupazioni esplicite.
- Una sala da 5 × 3 m con muretto, in cui il secondo gruppo richiede la rotazione e lo spostamento di una composizione vuota già prenotata da altri ospiti. Entrambe le assegnazioni vengono conservate e la geometria finale è valida.
- Protezione di composizioni occupate o bloccate.
- Nuova unione in un servizio successivo senza alterare le prenotazioni storiche.

I test preesistenti che richiedono tavoli occupati ora impostano esplicitamente tale stato, invece di dipendere dall'occupazione automatica della demo.

Comandi: `npm test`, `npm run build`. Ambiente: Windows, Node.js 20.9.0, npm 10.1.0.

## Prove nell'interfaccia

- Demo iniziale: T1 e T5 risultano prenotati durante il rispettivo intervallo, senza occupazione automatica.
- Giorno successivo senza prenotazioni: tutti i 12 tavoli disponibili, compresi T1 e T5.
- Inseriti due gruppi da 8 persone alle 19:30, con lo stesso nome, prima di confermare la prima proposta. Il contatore è passato da 12 a 10 dopo la prima anteprima, poi a 8 dopo la seconda.
- Approvazione e conferma: entrambe le prenotazioni confermate su composizioni distinte e conteggio rimasto a 8/12.
- Ricaricamento della build finale e ritorno al giorno del servizio: entrambe le assegnazioni conservate e contatore ancora a 8/12.

Le prove sono eseguite nell'origine locale dell'anteprima con dati dimostrativi. Non modificano i dati del sito pubblico e non vengono incluse nello ZIP.

## Limiti

La ricerca è limitata e non garantisce una soluzione ottimale in ogni sala teoricamente allestibile. Le prove automatiche della nuova ricerca sono state eseguite anche sul caso che obbliga a ruotare un'altra composizione; quel particolare allestimento non è stato ricostruito manualmente nell'editor. Non è stato ripetuto tutto il collaudo storico delle versioni 8 e 9.

La migrazione non chiude prenotazioni personalizzate realmente accomodate. Nei vecchi salvataggi privi di un momento di accomodamento, tratta come inizializzazione automatica soltanto i due esempi demo che coincidono ancora esattamente con i dati originari; gli esempi modificati vengono conservati.
