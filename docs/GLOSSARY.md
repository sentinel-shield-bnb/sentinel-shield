# Glossary

Shield was written in Spanish. Everything a user sees is in English, but code identifiers, file names, JSON fields and database columns stay in Spanish so that the deployed services and their data keep working. This table maps them.

| Spanish | English | Where |
| --- | --- | --- |
| `agente` | agent | The NEAR Intents agent ([`agente/`](../agente/)) |
| `vigia`, `vigilar` | watcher, watch | The Rust service that records the switch and prices |
| `defensa`, `defender` | defense, defend / pay | The loop that rescues loans; `defender` is the old name of `pay` |
| `ciclo`, `rescate` | pass, rescue | One minute of the defense loop, and what it does when a loan needs it |
| `proteger`, `rescatar`, `desproteger`, `prestamos` | protect, rescue, unprotect, loans | Loan commands |
| `prestamo(s)`, `prestatario`, `mercado` | loan(s), borrower, market | |
| `deuda`, `repago`, `colateral` | debt, repayment, collateral | |
| `caida`, `disparo`, `objetivo` | drop, trigger, target | A loan's rules: assumed price drop off-hours (New York closed or the stock switched off), and points below the liquidation limit |
| `sello`, `sellado`, `armado`, `pendiente` | seal, sealed, armed, pending | Invisible vaults; a loan is `armado` once the owner has signed |
| `fabrica` | factory | `ShieldVaultFactory` |
| `dueno` | owner | The passkey holder; [`web/dueno.html`](../web/dueno.html) is the owner's signing page |
| `politica`, `presupuesto`, `maximo` | policy, budget, max | The rules the owner signs |
| `saldo`, `reserva` | balance, reserve | The confidential balance |
| `deposito`, `destino`, `cantidad` | deposit, destination, amount | |
| `recarga` | top-up | Of the reserve ([`agente/src/depositos.mjs`](../agente/src/depositos.mjs)) or of the keeper's gas ([`agente/src/recarga.mjs`](../agente/src/recarga.mjs)) |
| `recibo`, `testigo`, `hoja`, `cabeza` | receipt, witness, leaf, head | NEAR's receipts and its transparency log ([`agente/src/recibo.mjs`](../agente/src/recibo.mjs)) |
| `copiloto`, `informe`, `propuesta`, `riesgo` | copilot, report, proposal, risk | |
| `verificar`, `comprobar`, `prueba` | verify, check, proof | |
| `modo real`, `simulacion` | live mode, simulation | |
| `congelar`, `descongelar` | freeze, unfreeze | |
| `estado`, `red`, `ayuda` | status, network, help | |
| `interruptor`, `posicion`, `mercados`, `informe` | switch, position, markets, report | Watcher commands |
| `horario`, `sesion`, `cierre`, `hueco` | schedule, session, closure, gap | New York's calendar, and blocks the radar still has to read |
| `historial`, `archivo` | history, archive | Old logs, read from a public archive ([`crates/lista/src/historial.rs`](../crates/lista/src/historial.rs)) |
| `enclave`, `canal`, `sesion`, `orden` | enclave, channel, session, order | The agent's attested machine and how the owner talks to it ([`agente/src/enclave.mjs`](../agente/src/enclave.mjs), [`canal.mjs`](../agente/src/canal.mjs)) |
| `atestacion`, `medidas`, `cita` | attestation, measurements, quote | What the enclave's processor signs ([`agente/src/tee.mjs`](../agente/src/tee.mjs)) |
| `gemelos` | twins | The two loans at the edge of Lista's limit, one with Shield behind it and one with nothing |
| `traslado`, `espejo`, `relevo`, `cubierta` | move, mirror, take-over, cover (list) | Moving the defense in, bringing the enclave's files to the website, who defends, and the loans the radar knows |
| `puerta`, `flujos`, `gestor`, `cuenta`, `salida` | door, flows, manager, account, exit / way out | The agent's way out through the Nym mixnet ([`puerta/`](../puerta/), [`agente/src/puerta.mjs`](../agente/src/puerta.mjs)) |
| `informe` | report | Also «door report» ([`agente/src/informe.mjs`](../agente/src/informe.mjs)) |
| `despliegue`, `secreto`, `huella` | deployment, secret, fingerprint | |
| `invitado`, `pedido`, `turno`, `directo` | guest, order, turn, live | A guest's real rescue ([`agente/src/invitados.mjs`](../agente/src/invitados.mjs)) |
| `robo`, `ladron` | robbery, thief | Anybody's order to pay their own address, which NEAR refuses ([`agente/src/robo.mjs`](../agente/src/robo.mjs)) |
| `charla`, `hablar`, `instrucciones` | talk, to speak, instructions | The AI that anybody can fool, and what it is told ([`agente/src/charla.mjs`](../agente/src/charla.mjs)) |
| `retirada`, `salida` (its file), `abrirSalida`, `cerrarSalida` | cash-out, way out, open it, close it | Taking money out of the reserve ([`agente/src/retirada.mjs`](../agente/src/retirada.mjs)); [`zcash.mjs`](../agente/src/zcash.mjs) reads Zcash addresses |
| `garantia`, `venta`, `vender`, `comprar`, `cuenta`, `peor` | collateral, sale, to sell, to buy, how much of it counts, the worst price it takes | The collateral in ZEC ([`agente/src/garantia.mjs`](../agente/src/garantia.mjs)) |
| `papel`, `mirada`, `barra`, `borrador`, `paseo`, `inicio` | paper (the loan, written down), look (everyone's or only its owner's), bar (over what is hidden), draft, walk (the page before any wallet), start (the front page) | The loan as it is seen: [`usar.js`](../web/usar.js), [`inicio.js`](../web/inicio.js) |
| `usar`, `cartera`, `ensayo`, `lista`, `casa`, `ruta`, `ciudad` | to use, wallet, rehearsal (the practice wallet), Lista, exchange, a swap's path, the city that draws a week of prices | The app: [`usar.js`](../web/usar.js), [`lista.js`](../web/lista.js), [`ciudad.js`](../web/ciudad.js) |
| `mesa`, `visita`, `prueba(s)`, `prestado`, `cuenta`, `sitio` | desk, visit, trial(s), lent, account, place | The money that visitors borrow to try it: [`agente/src/mesa.mjs`](../agente/src/mesa.mjs), [`web/mesa.js`](../web/mesa.js), [`web/visita.js`](../web/visita.js), [`web/abierta.js`](../web/abierta.js) |
| `casa`, `resto`, `cuenta`, `envolver`, `entrar` | house (Lista or Venus), what the rest of an account adds to a loan, account, to turn BNB into its token, to say that what is locked backs the loan | The loans on Venus ([`agente/src/venus.mjs`](../agente/src/venus.mjs), [`web/venus.js`](../web/venus.js)) |
| `gente`, `persona(s)`, `huella`, `guardia`, `vigilar`, `vigilados` | people, person(s), the hash of their passkey, guard, to watch, watched | Whoever has an agent of their own: what both halves read ([`gente.mjs`](../agente/src/gente.mjs)), their agent and their money ([`personas.mjs`](../agente/src/personas.mjs)), and the defense of their loans ([`guardia.mjs`](../agente/src/guardia.mjs)) |
| `privado`, `ingreso`, `mandar`, `luego`, `salir`, `olvidar`, `cuadrar`, `nodo` | private, money that comes in, to send, later, to leave, to forget, to even out (USDT into USDC), node | The same, in the page ([`web/privado.js`](../web/privado.js)) and in what it asks the enclave |
| `sinnombre`, `suyas`, `separar`, `plan(es)`, `cruda`, `vuelve`, `lote`, `enUna`, `numeroDe` | with no name, theirs (the addresses of their loans), to set apart, plan(s), a signed transaction, where the money comes back, a batch, all in one, the number of a share's address | A loan with no name on it: [`sinnombre.js`](../web/sinnombre.js), [`lista.js`](../web/lista.js), [`planes.mjs`](../agente/src/planes.mjs) |
| `movil`, `nucleo`, `llaves`, `lectura`, `hoja`, `puente`, `pasaporte`, `rama` | the phone's app, its core, keys, reading (of a transaction), the sheet that is signed, the bridge with the page, passkey, the branch that the loans' keys come out of | [`movil/`](../movil/) |
| `acciones`, `casa`, `tramo`, `cantidad`, `porPrueba` | shares, exchange, a pool's fee, amount, what the reserve needs for each trial | The shares that the desk offers (same file) |
| `cartera.js`, `pasaporte`, `clave`, `abrir`, `crear` | the passkey's wallet, passkey, private key, to open, to make | [`web/cartera.js`](../web/cartera.js) |
| `alertas`, `avisos`, `aparato`, `resumen` | alerts, alerts (on the page), device, the morning summary | What the owner's devices are told ([`agente/src/alertas.mjs`](../agente/src/alertas.mjs), [`web/avisos.js`](../web/avisos.js)) |
| `identidad`, `ficha` | ID, its registration file | The agent in BNB Chain's ERC-8004 registry ([`agente/src/identidad.mjs`](../agente/src/identidad.mjs)) |
| `estado` (`estado.json`), `parada` | state, stop | How awake the enclave is, day by day ([`agente/src/estado.mjs`](../agente/src/estado.mjs)) |
| `vivo`, `finde`, `mundo`, `cielo`, `datos`, `acciones` | live, weekend, world, sky, data, stocks | Files of the website. `finde` is the page «Crash», which used to be a weekend and is now one night |
| `estudio`, `liquidaciones`, `historias` | study, liquidations, stories | Lista's liquidations, played again with a reserve ([`estudio/`](../estudio/)) |
| `instalar`, `publicar`, `verificar` | install, publish, verify | The scripts in [`deploy/`](../deploy/) |
| `aviso` | warning | `Aviso` is an error shown to the user without a stack trace |
