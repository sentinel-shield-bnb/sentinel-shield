// Fake Sourcify and Etherscan to test deploy/verificar.mjs locally. They do not trust what they
// receive: they recompile the standard JSON input with solc, as the real ones do, and compare it with
// the local chain (creation code for the factory; deployed code without immutables, plus constructor
// arguments, for vaults). `creadas`: {address: transaction} of contracts whose arguments are compared with the
// transaction that made them.
import http from 'node:http';
import solc from 'solc';

export async function arrancarExploradores({ rpc, creadas = {} }) {
  const registro = [];
  const llamar = async (method, params) => (await (await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const compilados = new Map();
  function compilar(entrada) {
    const clave = JSON.stringify(entrada);
    if (!compilados.has(clave)) {
      const e = { ...entrada, settings: { ...entrada.settings, outputSelection: { '*': { '*': ['evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences'] } } } };
      compilados.set(clave, JSON.parse(solc.compile(JSON.stringify(e))));
    }
    return compilados.get(clave);
  }
  // Compares with the chain. Returns null if everything matches, or the reason it fails.
  async function comprobar({ entrada, identificador, direccion, args, tx }) {
    const [fichero, nombre] = identificador.split(':');
    const c = compilar(entrada).contracts?.[fichero]?.[nombre];
    if (!c) return `no ${identificador} in the input`;
    if (tx) {
      // Sourcify gets no arguments: it takes them from what follows the creation code
      const t = (await llamar('eth_getTransactionByHash', [tx])).input.toLowerCase();
      const propio = ('0x' + c.evm.bytecode.object).toLowerCase();
      const cuadra = args === undefined ? t.startsWith(propio) && t.length > propio.length : t === propio + args.toLowerCase();
      return cuadra ? null : 'the creation code does not match';
    }
    let enCadena = (await llamar('eth_getCode', [direccion, 'latest'])).slice(2).toLowerCase();
    let propio = c.evm.deployedBytecode.object.toLowerCase();
    for (const sitios of Object.values(c.evm.deployedBytecode.immutableReferences || {})) {
      for (const { start, length } of sitios) {
        const tapa = '0'.repeat(length * 2);
        enCadena = enCadena.slice(0, start * 2) + tapa + enCadena.slice((start + length) * 2);
        propio = propio.slice(0, start * 2) + tapa + propio.slice((start + length) * 2);
      }
    }
    if (enCadena !== propio) return 'the deployed code does not match';
    const creacion = '0x' + c.evm.bytecode.object + (args ?? '');
    if (args !== undefined && creadas[direccion.toLowerCase()]) {
      const t = (await llamar('eth_getTransactionByHash', [creadas[direccion.toLowerCase()]])).input;
      return t.toLowerCase() === creacion.toLowerCase() ? null : 'the constructor arguments do not match';
    }
    if (nombre === 'TrialAccount') {
      // made by the desk: running its creation again as the desk gives the very same code
      const mesa = '0x' + (await llamar('eth_call', [{ to: direccion, data: '0xea38d8d0' }, 'latest'])).slice(-40);
      const otra = await llamar('eth_call', [{ from: mesa, data: creacion }, 'latest']);
      return args === undefined || otra === (await llamar('eth_getCode', [direccion, 'latest'])) ? null : 'the constructor arguments do not match';
    }
    if (args !== undefined) {
      const sel = { MOOLAH: '0x195be17a', MARKET_ID: '0x454dab23', BORROWER: '0x065d570f', OWNER: '0x117803e3' };
      let esperado = '';
      for (const s of Object.values(sel)) esperado += (await llamar('eth_call', [{ to: direccion, data: s }, 'latest'])).slice(2).toLowerCase();
      if (esperado !== args.toLowerCase()) return 'the constructor arguments do not match';
    }
    return null;
  }

  const leerCuerpo = (req) => new Promise((ok) => { let d = ''; req.on('data', (x) => (d += x)); req.on('end', () => ok(d)); });
  const responder = (res, codigo, cuerpo) => { res.writeHead(codigo, { 'content-type': 'application/json' }); res.end(JSON.stringify(cuerpo)); };

  // --- Sourcify ---
  const trabajos = new Map();
  const verificadas = new Set();
  const sourcify = http.createServer(async (req, res) => {
    const m = req.url.match(/^\/v2\/verify\/(\d+)\/(0x[0-9a-fA-F]{40})$/);
    if (req.method === 'POST' && m) {
      const b = JSON.parse(await leerCuerpo(req));
      registro.push({ servicio: 'sourcify', cuerpo: b });
      if (verificadas.has(m[2].toLowerCase())) return responder(res, 409, { customCode: 'already_verified', message: 'ya verificada' });
      if (!b.stdJsonInput?.language || !/^\d+\.\d+\.\d+\+commit\.[0-9a-f]{8}$/.test(b.compilerVersion) || !b.contractIdentifier) return responder(res, 400, { customCode: 'bad_request', message: 'faltan campos' });
      const id = `trabajo-${trabajos.size + 1}`;
      const fallo = await comprobar({ entrada: b.stdJsonInput, identificador: b.contractIdentifier, direccion: m[2], tx: b.creationTransactionHash });
      if (!fallo) verificadas.add(m[2].toLowerCase());
      trabajos.set(id, { consultas: 0, direccion: m[2], fallo });
      return responder(res, 202, { verificationId: id });
    }
    const t = req.url.match(/^\/v2\/verify\/(trabajo-\d+)$/);
    if (req.method === 'GET' && t && trabajos.has(t[1])) {
      const j = trabajos.get(t[1]);
      if (j.consultas++ === 0) return responder(res, 200, { isJobCompleted: false, verificationId: t[1] });
      return responder(res, 200, j.fallo
        ? { isJobCompleted: true, verificationId: t[1], contract: { match: null, creationMatch: null, runtimeMatch: null, chainId: '31337', address: j.direccion }, error: { customCode: 'no_match', message: j.fallo, errorId: 'x' } }
        : { isJobCompleted: true, verificationId: t[1], contract: { match: 'exact_match', creationMatch: 'exact_match', runtimeMatch: 'exact_match', chainId: '31337', address: j.direccion } });
    }
    responder(res, 404, { customCode: 'not_found', message: req.url });
  });

  // --- Etherscan (API v2) ---
  const guids = new Map();
  const etherscan = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'POST') {
      const f = Object.fromEntries(new URLSearchParams(await leerCuerpo(req)));
      registro.push({ servicio: 'etherscan', chainid: url.searchParams.get('chainid'), campos: f });
      if (f.apikey !== 'clave-falsa') return responder(res, 200, { status: '0', message: 'NOTOK', result: 'Invalid API Key (#err2)|10' });
      if (f.module !== 'contract' || f.action !== 'verifysourcecode' || f.codeformat !== 'solidity-standard-json-input' || !/^v\d+\.\d+\.\d+\+commit\.[0-9a-f]{8}$/.test(f.compilerversion) || f.constructorArguements === undefined || f.constructorArguments !== undefined || f.licenseType !== '3') {
        return responder(res, 200, { status: '0', message: 'NOTOK', result: 'campos mal formados' });
      }
      const entrada = JSON.parse(f.sourceCode);
      // like BscScan: compiles with the output selection the input brings
      const sel = entrada.settings?.outputSelection?.['*']?.['*'] ?? [];
      if (!sel.includes('evm.deployedBytecode') || !sel.includes('metadata')) return responder(res, 200, { status: '1', message: 'OK', result: (guids.set('guid-roto', { consultas: 1, fallo: 'Other Exception - Please contact us for more information.' }), 'guid-roto') });
      const esFabrica = f.contractname.endsWith(':ShieldVaultFactory');
      let fallo;
      if (esFabrica) {
        const t = registro.find((r) => r.servicio === 'sourcify' && r.cuerpo.creationTransactionHash)?.cuerpo.creationTransactionHash;
        fallo = await comprobar({ entrada, identificador: f.contractname, direccion: f.contractaddress, args: f.constructorArguements, tx: t });
      } else {
        fallo = await comprobar({ entrada, identificador: f.contractname, direccion: f.contractaddress, args: f.constructorArguements });
      }
      const guid = `guid${guids.size + 1}`;
      guids.set(guid, { consultas: 0, fallo });
      return responder(res, 200, { status: '1', message: 'OK', result: guid });
    }
    if (url.searchParams.get('action') === 'checkverifystatus') {
      const g = guids.get(url.searchParams.get('guid'));
      if (!g || url.searchParams.get('apikey') !== 'clave-falsa') return responder(res, 200, { status: '0', message: 'NOTOK', result: 'Unknown UID' });
      if (g.consultas++ === 0) return responder(res, 200, { status: '0', message: 'NOTOK', result: 'Pending in queue' });
      return responder(res, 200, g.fallo ? { status: '0', message: 'NOTOK', result: g.fallo.startsWith('Other Exception') ? g.fallo : `Fail - Unable to verify. ${g.fallo}` } : { status: '1', message: 'OK', result: 'Pass - Verified' });
    }
    responder(res, 404, { status: '0', result: 'not found' });
  });

  const escuchar = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)));
  const sourcifyUrl = await escuchar(sourcify);
  const etherscanUrl = (await escuchar(etherscan)) + '/v2/api';
  return { sourcifyUrl, etherscanUrl, registro, cerrar: () => { sourcify.close(); etherscan.close(); } };
}
