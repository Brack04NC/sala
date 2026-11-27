# Verifiche della consegna v9

Data: 28 ottobre 2026. Base: v8, commit `af15e88430b78960f630d506d4dc99c769b53e74`.

## Modifiche

1. Cambio di data, ora, durata o riassetto: nuova valutazione dei tavoli per tutto l'intervallo; rilascio della precedente assegnazione. Se non c'è disponibilità, la richiesta resta salvata in attesa.
2. Cambio della vista oraria: nuova proposta costruita dalla sala operativa e annullamento dell'approvazione precedente. La conferma controlla revisione, giorno, orario e tavoli protetti.
3. Dopo mezzanotte: data di calendario successiva, conservando appartenenza e ordinamento nel servizio serale fino alle 01:00.
4. Riduzione: separazione e riposizionamento dei tavoli eccedenti. La ricerca può riposizionare altri tavoli liberi se il vecchio ingombro non basta per la separazione. I tavoli liberati non conservano legami con la prenotazione ridotta e possono ricevere altre assegnazioni o essere mossi manualmente.
5. Se la separazione è impossibile, la richiesta resta in attesa invece di riutilizzare come risolta la composizione sovradimensionata. Sono rispettate altre prenotazioni, occupazioni e blocchi manuali espliciti; questi ultimi non si propagano ai componenti separati.
6. README allineato; comando dei test compatibile con Windows senza espansione dei caratteri jolly.

## Test automatici

69 test: i 56 preesistenti e 13 nuovi test in `tests/replanning.test.ts`. Coprono cambi d'orario e intervallo, rilascio delle vecchie risorse, slot impossibili, cambio di contesto della proposta, occupazione, calendario attraverso fine mese/anno e anno bisestile, prenotazioni dopo mezzanotte, riuso e movimento indipendente dei tavoli, riduzioni ripetute, blocchi, riposizionamento di altro arredo libero e separazione impossibile.

Comandi:

```text
npm test
npm run build
```

Ambiente: Windows, Node.js 20.9.0, npm 10.1.0. TypeScript e Vite verificano e producono la build statica inclusa in `dist`.

## Prove eseguite nell'interfaccia locale

- Servizio del 28 ottobre, cursore alle 00:30: il modulo ha proposto **29 ottobre, 00:30**. La prenotazione di prova è rimasta nel servizio del 28, dopo quelle serali, ed è stata conservata dopo ricaricamento.
- Gruppo di prova da 15 persone nel servizio demo: generazione dell'anteprima e approvazione.
- Cambio della vista dalle 18:00 alle 19:00 dopo l'approvazione: disposizione ricalcolata, ritorno al pulsante **Approva disposizione**, nuova approvazione necessaria.
- Conferma dell'allestimento e modifica da 15 a 4 persone: nuova proposta, assegnazione a T6 e separazione dei componenti eccedenti. Due componenti sono stati riutilizzati dal motore per un'altra prenotazione già in attesa; gli altri sono rimasti disponibili.
- Conferma della riduzione: T8 è risultato disponibile, privo di prenotazioni. In modalità libera è stato spostato autonomamente con la tastiera da X=6,40 a X=6,41 m, mantenendo Y=6,25 m.
- Modifica della prenotazione ridotta dalle 18:00 alle 20:00: assegnazione passata da T6 a T8, essendo T6 già richiesto da Luca Ferrari nel nuovo intervallo. T6 è tornato disponibile alle 18:00.
- Ricaricamento: conservati la nuova assegnazione a T8 e l'ospite delle 00:30 nel servizio corretto.

Le prove locali hanno usato solo dati dimostrativi nell'origine dell'anteprima. Questi dati di prova non fanno parte dello ZIP o della build.

## Limiti delle verifiche

Non sono state ripetute tutte le prove manuali storiche della v8, né una verifica completa a 390/1440 px. Per il movimento manuale è stato verificato il comando da tastiera; i controlli automatici coprono le stesse regole geometriche usate dal trascinamento. L'algoritmo di ricerca resta limitato e non garantisce una soluzione per ogni configurazione teoricamente possibile.

I salvataggi locali precedenti mantengono schema e chiave. Lo ZIP v8 originale è conservato come versione recuperabile.
