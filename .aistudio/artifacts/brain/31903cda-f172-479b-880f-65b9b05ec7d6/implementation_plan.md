# Risoluzione Crash Client-Side e 502 su "Dettagli Nodo"

Risoluzione del crash client-side React (`TypeError: e.toFixed is not a function`) e dell'errore HTTP 502 generati al click del pulsante "Dettagli Nodo" in produzione sul dominio `wol.muzzi.dynu.net`.

### User Review & Critical Decisions

> [!IMPORTANT]
> **Causa Radice Identificata:** 
> 1. **Crash Client-side (`TypeError: e.toFixed is not a function`):** L'API nativa di Proxmox VE (`/api2/json/nodes/{node}/status`) restituisce `loadavg` come array di stringhe (`["0.45", "0.32", "0.28"]`) oppure stringa formattata, mentre il componente `components/NodeDetailsModal.tsx` eseguiva ciecamente `.toFixed(2)` assumendo che gli elementi fossero numeri primitivi. In JavaScript, le stringhe non possiedono il metodo `.toFixed()`, innescando un'eccezione non gestita durante il rendering di React che abbatte l'intero albero dell'applicazione (`Application error: a client-side exception has occurred`).
> 2. **HTTP 502 su `/api/proxmox/node-stats`:** Quando l'interrogazione delle metriche del nodo fallisce (es. timeout di rete verso `wol.muzzi.dynu.net`, mismatch del nome nodo prima del discovery dinamico o ticket di sessione temporaneamente non valido), la rotta restituisce uno stato 502 non gestito in modo degradato, lasciando `nodeStats` a `null` o corrotto nel frontend.

- **Decisione 1 (Normalizzazione Universale di `loadavg` & Metriche Hardware)**: Implementare un parser difensivo sia a livello server (`lib/proxmox.ts`) che a livello client (`components/NodeDetailsModal.tsx`) che converte in modo sicuro qualsiasi formato (`number`, `string`, `Array<string | number>`) in numeri validi con fallback a `0.00`, azzerando qualsiasi rischio di eccezione `TypeError`.
- **Decisione 2 (Resilienza e Graceful Degradation in `NodeDetailsModal`)**: Aggiungere uno stato di caricamento/recupero ed Error Boundary interno nel modale dei dettagli nodo. Se `nodeStats` non è ancora disponibile o l'endpoint risponde con 502, il modale mostrerà un placeholder elegante con pulsante "Riprova" invece di chiudersi silenziosamente o andare in crash.
- **Decisione 3 (Risoluzione Dinamica del Nodo in `getProxmoxNodeStatus`)**: Allineare il recupero dello stato nodo con il discovery automatico (`discoveredNodeName`) già attivo in `/api/proxmox/vms`, garantendo che l'interrogazione utilizzi sempre il nome del nodo reale (es. `pve` o `proxmox`) prevenendo risposte HTTP 502 per nodo inesistente.

---

### 1. Overview & Core Concept

- **Cosa fa**: Ripristina il corretto funzionamento del pulsante "Dettagli Nodo" (`ServerStatusBar`), eliminando il crash dell'interfaccia e garantendo che il modale visualizzi in sicurezza le metriche hardware (CPU, RAM, Uptime, Kernel, Storage RootFS e Load Average).
- **Target Persona**: Amministratore di sistema che accede al pannello di controllo remoto Proxmox tramite reverse proxy (`wol.muzzi.dynu.net`).
- **Valore Chiave**: Affidabilità a livello Enterprise con conformità al Master System Instructions v5.12 (nessun 500/502 non gestito, resilienza assoluta contro formati dati eterogenei restituiti dall'hypervisor).

---

### 2. User Experience & Visual Design

- **Flusso Utente**:
  1. L'utente clicca su **Dettagli Nodo** nella barra di stato del server.
  2. Il modale si apre istantaneamente senza provocare crash dell'app.
  3. Se i dati delle metriche sono già in cache, vengono visualizzati i grafici e i dettagli con formattazione protetta (Load Average a 1, 5 e 15 minuti formattato con 2 decimali, RAM e disco calcolati senza divisioni per zero).
  4. Se la rotta `/api/proxmox/node-stats` ha restituito un errore temporaneo (502), il modale visualizza un banner informativo contestuale con le opzioni "Aggiorna Dati" e diagnostica, senza bloccare la navigazione o mostrare la pagina di errore di Next.js.
- **Feedback & Motion**:
  - Transizioni fluide di apertura/chiusura modale in stile Tailwind dark theme (`bg-slate-900`, `border-slate-700`).
  - Skeleton loader animato se i dati hardware sono in fase di sincronizzazione.

---

### 3. Key Product Decisions & Trade-Offs

- **Decisione: Parser difensivo a due livelli (BFF Server + Componente Client)**:
  - *Approccio Scelto*: Normalizzare `loadavg` in `lib/proxmox.ts` trasformando ogni valore in numero (`parseFloat(val) || 0`) e aggiungere un formatter difensivo in `lib/formatters.ts` (`formatLoadAvg(v: unknown): string`).
  - *Motivazione*: Previene bug simili in qualunque altro componente futuro e difende il rendering client anche in presenza di risposte API legacy o parziali.
  - *Alternative scartate*: Modificare solo il componente client lasciando il tipo TypeScript non sincronizzato con l'output reale dell'API di Proxmox.
- **Decisione: Gestione Fallback dell'endpoint `/api/proxmox/node-stats`**:
  - *Approccio Scelto*: Quando Proxmox non è raggiungibile o restituisce errore temporaneo, l'endpoint registra il log in RAM (`memoryLogger`) e restituisce un payload degradato con flag `online: false` e messaggio descrittivo invece di un secco HTTP 502 che abbatte la pipeline di polling.
  - *Motivazione*: Impedisce al frontend di entrare in stato di blocco e allinea la rotta con il pattern di Graceful Sandbox Degradation del Master System Instructions v5.12.

---

### 4. Technical Architecture & Data Strategy

```
┌─────────────────────────────────────────────────────────────┐
│                      Client Browser                         │
│               (https://wol.muzzi.dynu.net)                  │
└──────────────────────────────┬──────────────────────────────┘
                               │ Click "Dettagli Nodo"
                               ▼
┌─────────────────────────────────────────────────────────────┐
│                 components/NodeDetailsModal                 │
│  - Defensive formatters: formatLoadAvg, formatBytes         │
│  - Zero-division guard: ramPct, diskPct                     │
│  - Loading & Error state graceful UI fallback               │
└──────────────────────────────┬──────────────────────────────┘
                               │ fetch('/api/proxmox/node-stats')
                               ▼
┌─────────────────────────────────────────────────────────────┐
│              app/api/proxmox/node-stats/route               │
│  - Resilient error handling (Graceful degradation)          │
│  - Active node resolution via discoveredNodeName            │
└──────────────────────────────┬──────────────────────────────┘
                               │ proxmoxFetch('/nodes/{node}/status')
                               ▼
┌─────────────────────────────────────────────────────────────┐
│                    Proxmox VE Hypervisor                    │
│      GET /api2/json/nodes/{node}/status (PVE 8.x)           │
│      Returns loadavg: ["0.45", "0.32", "0.28"] (strings)    │
└─────────────────────────────────────────────────────────────┘
```

#### Modifiche Chirurgiche Pianificate:

1. **`lib/formatters.ts`**:
   - Creazione della funzione di utilità protetta `formatLoadAvg(val: unknown): string` che gestisce indistintamente `number`, `string`, `null`, `undefined` e applica `.toFixed(2)` solo su valori numerici validati tramite `Number(val)`.

2. **`components/NodeDetailsModal.tsx`**:
   - Sostituzione di `v.toFixed(2)` con `formatLoadAvg(v)`.
   - Protezione da divisione per zero in `ramPct` e `diskPct` (`total > 0 ? ... : 0`).
   - Gestione dello stato in cui `nodeStats` è assente o in caricamento, visualizzando un'interfaccia elegante di attesa invece di restituire `null`.

3. **`lib/proxmox.ts`**:
   - Aggiornamento dell'interfaccia `ProxmoxNodeStatus`:
     `loadavg?: Array<number | string>;`
   - Normalizzazione dei dati in `getProxmoxNodeStatus()`: casting esplicito degli elementi di `data.loadavg` tramite `parseFloat`.
   - Utilizzo prioritario di `discoveredNodeName` con fallback su `env.PROXMOX_NODE`.

4. **`app/api/proxmox/node-stats/route.ts`**:
   - Ritorno di payload strutturato con graceful fallback anche in caso di timeout o errore di comunicazione con l'host, prevenendo il blocco 502 sul client.
