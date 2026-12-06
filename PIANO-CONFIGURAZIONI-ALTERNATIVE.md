# Sala · Confronto tra più configurazioni

Chi prepara il servizio deve poter confrontare sulla stessa piantina più modi di sistemare una prenotazione o l’intera fascia oraria, ritoccare una disposizione e confermare quella da allestire. Propongo di mostrare fino a tre alternative distinte per ricerca, oltre alla disposizione attuale come riferimento.

## 1. Generare le alternative

- Estendere la ricerca in `src/planner.ts` e `src/engine.ts`. Oggi il motore valuta diverse combinazioni, ma `planJoin` restituisce una sola tavolata e `optimize` una sola proposta. Includere nella ricerca i tavoli singoli e le composizioni già utilizzabili, anche quando la prima assegnazione soddisfa già la richiesta.
- Per una singola prenotazione, partire ogni volta dalla stessa sala, rendere riassegnabili i suoi tavoli quando il servizio lo consente e proteggere le altre prenotazioni. Per l’intera fascia, mantenere un piccolo insieme di piani parziali mentre si assegnano le richieste in attesa. Una scelta fatta per il primo gruppo può liberare i tavoli adatti al successivo.
- Esplorare linea, blocco, L, U ed E quando compatibili con inventario e sala. Verificare su ogni candidato contatti tra tavoli, sedie realmente utilizzabili, capotavola esposti, porte, colonna, corridoio dell’armadio, accesso di ospiti e personale, occupazioni e tempi di riassetto.
- Privilegiare le opzioni che sistemano più richieste della fascia. Tra opzioni con pari copertura, selezionare quelle che offrono un vantaggio misurabile per ingombro, numero di spostamenti o larghezza dei passaggi. Distinguere le varianti per effetto sul servizio. Scambiare due rettangolari equivalenti nella stessa impronta non giustifica una seconda scheda, salvo che cambi un’assegnazione o il lavoro di allestimento.
- Conservare il calcolo nel Web Worker, con un limite complessivo di tempo e tentativi. Restituire i candidati verificati e distinguere una ricerca interrotta al limite da un vincolo accertato, come una capienza insufficiente.

## 2. Confrontare sulla piantina

- In prenotazione, **Trova disposizioni** apre le alternative per quel gruppo. Nella sala, **Ottimizza** mostra le proposte per l’intera fascia. La disposizione attuale è sempre richiamabile per confronto.
- Ogni scheda mostra la forma e il vantaggio effettivo, i posti utilizzabili rispetto agli ospiti, i tavoli da spostare o ruotare, i tavoli ancora disponibili nell’intervallo e il passaggio minimo quando misurato. Per la fascia mostra anche le prenotazioni assegnate e quelle in attesa. Per forme concave, evidenziare sulla piantina quali zone rimangono utilizzabili da altri gruppi.
- Selezionare una scheda aggiorna tavoli, sedie, passaggi e assegnazioni nella stessa anteprima, mantenendo scala e orientamento. Il confronto deve funzionare su telefono e da tastiera. Con un solo risultato si mostra quello. Con zero risultati si espone il motivo disponibile, con accesso alla composizione manuale dove prevista.

## 3. Modificare e confermare

- Nell’editor della prenotazione, permettere di aggiungere, agganciare, far scorrere e ruotare tavoli nella variante selezionata. Ricalcolare posti e percorsi dopo ogni modifica. Conservare il ritocco nella relativa bozza quando si passa a un’altra variante e si torna indietro.
- Mantenere le alternative come bozze della sessione di confronto. Chiudendo si torna alla sala operativa. Alla conferma, verificare di nuovo revisione, data, fascia, disponibilità e geometria. Salvare la scelta e il relativo storico in un’unica operazione. Nel flusso di sala mantenere la conferma dell’allestimento fisico quando sono previsti spostamenti.
- Se cambiano prenotazioni, numero di ospiti, orario o sala, invalidare le anteprime precedenti e proporre un nuovo calcolo.

## 4. Criteri di accettazione

1. In una sala di prova con almeno due disposizioni valide e distinte, il gestore può visualizzarle entrambe, modificare la seconda, tornare alla prima e infine confermare la seconda. La sala operativa e lo storico cambiano soltanto alla conferma.
2. Nella demo da 7 × 10 m, aprire la prenotazione da 45 prima del servizio. Usare come riferimento la L attuale da 49 posti. Ogni alternativa presentata deve tenere i 45 ospiti in una tavolata connessa, conservare le prenotazioni sovrapposte da 6, 6 e 8, lasciare libero il corridoio destro e rispettare la colonna a 4 m dal lato sinistro. Verificare sulla pianta le sedute 3+3 e il capotavola quando il bordo è libero.
3. Per l’intera fascia, provare due richieste in attesa che competono per gli stessi tavoli. Una proposta che le sistema entrambe deve precedere una che ne sistema soltanto una.
4. Coprire con test automatici i casi di zero, una e più alternative, i duplicati, il limite di ricerca, l’annullamento e il rifiuto di una proposta divenuta obsoleta. In Chromium verificare selezione, modifica, conferma e ricaricamento anche con viewport mobile.
