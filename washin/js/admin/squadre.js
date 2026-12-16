// Squadre: anagrafica, componenti e assegnazione (anche temporanea) ai contratti. Tabelle v48.
import supabase from '../supabase.js'
import { showToast } from './clienti.js'

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const nomeOp = p => `${p?.nome || ''} ${p?.cognome || ''}`.trim() || '—'
const oggiIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const fmtData = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit' }) : ''
// "ROSSI" / "d'angelo" -> "Rossi" / "D'Angelo"; i cognomi già scritti misti restano come sono
const maiuscoleCognome = c => (c === c.toUpperCase() || c === c.toLowerCase())
  ? c.toLowerCase().replace(/(^|[\s'’\-])(\p{L})/gu, (_, sep, l) => sep + l.toUpperCase())
  : c
// Nome della squadra dai cognomi dei componenti, in ordine alfabetico: "Bianchi - Rossi".
// Due componenti con lo stesso cognome si distinguono con l'iniziale del nome.
export function nomeDaCognomi(profili) {
  const voci = profili.filter(Boolean).map(p => ({
    cognome: maiuscoleCognome(String(p.cognome || p.nome || '').trim().replace(/\s+/g, ' ')),
    nome: String(p.nome || '').trim(),
  })).filter(v => v.cognome)
  const conta = new Map()
  for (const v of voci) conta.set(v.cognome.toLowerCase(), (conta.get(v.cognome.toLowerCase()) || 0) + 1)
  return voci
    .map(v => conta.get(v.cognome.toLowerCase()) > 1 && v.nome && v.nome !== v.cognome ? `${v.cognome} ${v.nome[0].toUpperCase()}.` : v.cognome)
    .sort((a, b) => a.localeCompare(b, 'it', { sensitivity: 'base' }))
    .join(' - ')
}
const COLORI = ['#0d9488', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#ca8a04', '#16a34a', '#475569']

let _squadre = []      // con componenti e contratti
let _profili = []
let _contratti = []
let _sel = null        // id squadra aperta ('new' = nuova)

// Stato di un'assegnazione rispetto a oggi
function statoPeriodo(r, oggi = oggiIso()) {
  if (r.dal > oggi) return 'futura'
  if (r.al && r.al < oggi) return 'conclusa'
  return 'attiva'
}
export function periodoLabel(r) {
  return r.al ? `dal ${fmtData(r.dal)} al ${fmtData(r.al)}` : `dal ${fmtData(r.dal)}`
}

function render() {
  const sec = document.getElementById('squadre')
  if (!sec) return
  sec.innerHTML = `
    <style>
      #squadre input[type=checkbox] { width:auto; padding:0; }
      #squadre input[type=color] { width:38px; height:32px; padding:0; border:none; background:none; }
      #squadre table input, #squadre table select { width:auto; }
      .sq-card { cursor:pointer; border:1.5px solid var(--gray-200); border-radius:10px; padding:12px 14px; background:#fff; }
      .sq-card.on { border-color:#0d9488; box-shadow:0 0 0 2px rgba(13,148,136,.15); }
      .sq-dot { display:inline-block; width:12px; height:12px; border-radius:50%; vertical-align:middle; margin-right:6px; }
      .sq-grid { display:grid; grid-template-columns:minmax(240px,320px) 1fr; gap:16px; align-items:start; }
      @media (max-width: 800px) { .sq-grid { grid-template-columns:1fr; } }
    </style>
    <div class="page-header" style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;">
      <div>
        <h1>Squadre</h1>
        <p style="color:var(--gray-500);margin-top:8px;">Gruppi di operatori da assegnare ai contratti, anche solo per un periodo.</p>
      </div>
      <button class="btn btn-primary" id="sq-nuova">+ Nuova squadra</button>
    </div>
    <div class="sq-grid">
      <div>
        <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--gray-500);margin-bottom:8px;">
          <input type="checkbox" id="sq-mostra-inattive"> Mostra squadre non attive
        </label>
        <div id="sq-lista" style="display:flex;flex-direction:column;gap:8px;"></div>
      </div>
      <div id="sq-dettaglio"></div>
    </div>
  `
  document.getElementById('sq-nuova').addEventListener('click', () => { _sel = 'new'; renderLista(); renderDettaglio() })
  document.getElementById('sq-mostra-inattive').addEventListener('change', renderLista)
  document.getElementById('sq-lista').addEventListener('click', e => {
    const c = e.target.closest('[data-squadra]')
    if (!c) return
    _sel = c.dataset.squadra
    renderLista(); renderDettaglio()
  })
}

async function carica() {
  const [sq, pr, ct] = await Promise.all([
    supabase.from('squadre')
      .select('*, squadre_operatori(operatore_id), squadre_contratti(id, contratto_id, dal, al, note)')
      .order('nome'),
    supabase.from('profili').select('id, nome, cognome, attivo').order('nome'),
    supabase.from('contratti').select('id, numero_contratto, stato, clienti(nome_breve, ragione_sociale, indirizzo, citta)'),
  ])
  if (sq.error) {
    console.error(sq.error)
    const msg = /squadre/.test(sq.error.message || '') ? 'Tabelle squadre mancanti: applica la migrazione v48.' : 'Errore caricamento squadre'
    document.getElementById('sq-lista').innerHTML = `<p style="color:#b91c1c;font-size:13px;">${esc(msg)}</p>`
    return
  }
  _squadre = sq.data || []
  _profili = pr.data || []
  _contratti = (ct.data || []).map(k => ({
    id: k.id, stato: k.stato,
    nome: `${k.clienti?.nome_breve || k.clienti?.ragione_sociale || '—'}${k.numero_contratto ? ' (' + k.numero_contratto + ')' : ''}`,
    indirizzo: [k.clienti?.indirizzo, k.clienti?.citta].filter(Boolean).join(', '),
    cerca: [k.clienti?.nome_breve, k.clienti?.ragione_sociale, k.numero_contratto, k.clienti?.indirizzo, k.clienti?.citta]
      .filter(Boolean).join(' ').toLowerCase(),
  })).sort((a, b) => a.nome.localeCompare(b.nome, 'it', { numeric: true }))
  renderLista()
  renderDettaglio()
}

function renderLista() {
  const box = document.getElementById('sq-lista')
  if (!box) return
  const tutte = document.getElementById('sq-mostra-inattive')?.checked
  const lista = _squadre.filter(s => tutte || s.attiva || s.id === _sel)
  if (!lista.length) {
    box.innerHTML = '<p style="font-size:13px;color:var(--gray-500);">Nessuna squadra. Crea la prima con "+ Nuova squadra".</p>'
    return
  }
  const profilo = id => _profili.find(p => p.id === id)
  box.innerHTML = lista.map(s => {
    const comp = (s.squadre_operatori || []).map(o => nomeOp(profilo(o.operatore_id)))
    const attivi = (s.squadre_contratti || []).filter(r => statoPeriodo(r) === 'attiva').length
    return `
      <div class="sq-card${s.id === _sel ? ' on' : ''}" data-squadra="${s.id}">
        <div style="font-weight:600;font-size:14px;"><span class="sq-dot" style="background:${esc(s.colore)}"></span>${esc(s.nome)}
          ${s.attiva ? '' : '<span class="badge" style="margin-left:6px;">non attiva</span>'}</div>
        <div style="font-size:12px;color:var(--gray-500);margin-top:4px;">${comp.length ? esc(comp.join(', ')) : 'Nessun componente'}</div>
        <div class="nascondi-operatrice" style="font-size:12px;color:var(--gray-500);margin-top:2px;">${attivi} contratt${attivi === 1 ? 'o' : 'i'} in corso</div>
      </div>`
  }).join('')
}

function rigaContrattoHtml(r = {}) {
  const k = _contratti.find(x => x.id === r.contratto_id)
  const st = r.dal ? statoPeriodo(r) : ''
  const badge = st === 'attiva' ? '<span class="badge badge-success">in corso</span>'
    : st === 'futura' ? '<span class="badge badge-info">futura</span>'
    : st === 'conclusa' ? '<span class="badge">conclusa</span>' : ''
  return `
    <tr data-riga="${r.id || ''}">
      <td><input type="hidden" data-f="contratto_id" value="${esc(r.contratto_id || '')}">
        <strong style="font-size:13px;">${esc(k?.nome || 'Contratto')}</strong>
        ${k?.indirizzo ? `<br><small style="color:var(--gray-500);">${esc(k.indirizzo)}</small>` : ''}</td>
      <td><input type="date" class="form-input" data-f="dal" value="${esc(r.dal || oggiIso())}"></td>
      <td><input type="date" class="form-input" data-f="al" value="${esc(r.al || '')}" title="Vuoto = senza scadenza"></td>
      <td><input type="text" class="form-input" data-f="note" value="${esc(r.note || '')}" placeholder="es. copertura ferie" style="min-width:140px;"></td>
      <td style="white-space:nowrap;">${badge}</td>
      <td><button type="button" class="btn btn-secondary btn-sm" data-azione="togli" title="Togli">✕</button></td>
    </tr>`
}

function renderDettaglio() {
  const box = document.getElementById('sq-dettaglio')
  if (!box) return
  if (!_sel) {
    box.innerHTML = '<div class="card"><p style="font-size:13px;color:var(--gray-500);margin:0;">Seleziona una squadra a sinistra o creane una nuova.</p></div>'
    return
  }
  const s = _sel === 'new'
    ? { nome: '', colore: COLORI[_squadre.length % COLORI.length], attiva: true, squadre_operatori: [], squadre_contratti: [] }
    : _squadre.find(x => x.id === _sel)
  if (!s) { _sel = null; renderDettaglio(); return }
  const comp = new Set((s.squadre_operatori || []).map(o => o.operatore_id))
  const profiloDi = id => _profili.find(p => p.id === id)
  // Nome automatico: sempre per le squadre nuove; per le esistenti se il nome è vuoto
  // o coincide già con i cognomi (un nome scritto a mano resta, finché non si spunta)
  const auto = _sel === 'new' || !s.nome?.trim() || s.nome.trim() === nomeDaCognomi([...comp].map(profiloDi))
  // Un operatore sta in una sola squadra: chi è già in un'altra non si può spuntare
  const altrove = new Map()
  for (const x of _squadre) if (x.id !== s.id) for (const o of x.squadre_operatori || []) altrove.set(o.operatore_id, x.nome)
  const operatori = _profili.filter(p => p.attivo !== false || comp.has(p.id))
  const righe = [...(s.squadre_contratti || [])].sort((a, b) => (b.dal || '').localeCompare(a.dal || ''))
  const assegnati = new Set(righe.map(r => r.contratto_id))
  // Altre squadre che hanno il contratto in corso o in futuro (solo come informazione)
  const altreSq = new Map()
  for (const x of _squadre) if (x.id !== s.id) for (const r of x.squadre_contratti || []) {
    if (statoPeriodo(r) === 'conclusa') continue
    altreSq.set(r.contratto_id, [...(altreSq.get(r.contratto_id) || []), x.nome])
  }
  const contrattiLista = _contratti.filter(k => k.stato === 'attivo' || assegnati.has(k.id))

  box.innerHTML = `
    <div class="card">
      <div style="display:grid;grid-template-columns:2fr auto 2fr;gap:12px;align-items:end;">
        <div style="font-size:13px;font-weight:600;">
          <label for="sq-nome">Nome squadra</label>
          <input type="text" id="sq-nome" class="form-input" value="${esc(s.nome)}" placeholder="es. Squadra A"${auto ? ' readonly' : ''} style="display:block;margin-top:4px;">
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:400;margin-top:4px;color:var(--gray-600);">
            <input type="checkbox" id="sq-nome-auto"${auto ? ' checked' : ''}> Nome dai cognomi dei componenti
          </label>
        </div>
        <label style="font-size:13px;font-weight:600;">Colore
          <input type="color" id="sq-colore" value="${esc(s.colore)}" style="display:block;margin-top:4px;">
        </label>
        <label style="font-size:13px;font-weight:600;">Capo squadra
          <select id="sq-capo" class="form-input" style="display:block;margin-top:4px;">
            <option value="">— nessuno —</option>
            ${operatori.map(p => `<option value="${p.id}"${p.id === s.capo_squadra_id ? ' selected' : ''}>${esc(nomeOp(p))}</option>`).join('')}
          </select>
        </label>
      </div>
      <label style="display:flex;align-items:center;gap:6px;font-size:13px;margin-top:10px;">
        <input type="checkbox" id="sq-attiva"${s.attiva ? ' checked' : ''}> Squadra attiva
      </label>

      <h3 style="font-size:14px;margin:18px 0 6px;">Componenti</h3>
      <input type="search" id="sq-cerca-op" class="form-input" placeholder="Cerca operatore…" style="max-width:240px;margin-bottom:8px;">
      <div id="sq-componenti" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:4px 12px;max-height:220px;overflow-y:auto;padding:8px 10px;border:1.5px solid var(--gray-300);border-radius:8px;">
        ${operatori.map(p => `
          <label data-nome="${esc(nomeOp(p).toLowerCase())}" style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:400;${altrove.has(p.id) ? 'opacity:.5;' : ''}"
            ${altrove.has(p.id) ? `title="Già in ${esc(altrove.get(p.id))}"` : ''}>
            <input type="checkbox" data-operatore="${p.id}"${comp.has(p.id) ? ' checked' : ''}${altrove.has(p.id) ? ' disabled' : ''}> ${esc(nomeOp(p))}
            ${altrove.has(p.id) ? `<small style="color:var(--gray-500);">(${esc(altrove.get(p.id))})</small>` : ''}
          </label>`).join('') || '<span style="font-size:12px;color:var(--gray-500);">Nessun operatore attivo</span>'}
      </div>

      <div class="nascondi-operatrice">
      <h3 style="font-size:14px;margin:18px 0 6px;"><span class="nascondi-giro">Contratti assegnati</span><span class="solo-giro">Coperture temporanee</span></h3>
      <p class="nascondi-giro" style="font-size:12px;color:var(--gray-500);margin:0 0 8px;">Nel periodo indicato la squadra sostituisce gli operatori fissi del contratto (sui fogli ore il contratto passa alla squadra). Lascia vuota la data "al" se l'assegnazione non ha scadenza; per una copertura temporanea (es. ferie) metti le due date.</p>
      <p class="solo-giro" style="font-size:12px;color:var(--gray-500);margin:0 0 8px;">I contratti si assegnano alla squadra con i Giri. Qui metti solo le coperture temporanee (es. ferie), con le due date: in quei giorni la squadra fa il contratto al posto di quella del giro.</p>
      <input type="search" id="sq-cerca-contr" class="form-input" placeholder="Cerca contratto (nome, numero, indirizzo)…" style="max-width:320px;margin-bottom:8px;">
      <div id="sq-lista-contratti" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:4px 12px;max-height:220px;overflow-y:auto;padding:8px 10px;border:1.5px solid var(--gray-300);border-radius:8px;">
        ${contrattiLista.map(k => `
          <label data-cerca="${esc(k.cerca)}" style="display:flex;align-items:flex-start;gap:6px;font-size:13px;font-weight:400;" title="${esc(k.indirizzo)}">
            <input type="checkbox" data-contratto="${k.id}"${assegnati.has(k.id) ? ' checked' : ''} style="margin-top:2px;">
            <span>${esc(k.nome)}${k.indirizzo ? `<br><small style="color:var(--gray-500);">${esc(k.indirizzo)}</small>` : ''}
              ${altreSq.has(k.id) ? `<br><small style="color:#b45309;">anche: ${esc(altreSq.get(k.id).join(', '))}</small>` : ''}</span>
          </label>`).join('') || '<span style="font-size:12px;color:var(--gray-500);">Nessun contratto attivo</span>'}
      </div>
      <div class="table-container" style="margin-top:10px;"><table class="washin-table">
        <thead><tr><th>Contratto</th><th>Dal</th><th>Al</th><th>Note</th><th></th><th></th></tr></thead>
        <tbody id="sq-contratti">${righe.map(rigaContrattoHtml).join('')}</tbody>
      </table></div>
      <p id="sq-contratti-vuoto" style="font-size:12px;color:var(--gray-500);margin:6px 0 0;${righe.length ? 'display:none;' : ''}">Spunta i contratti nell'elenco sopra: compaiono qui con le date da completare.</p>
      </div>

      <label style="display:block;font-size:13px;font-weight:600;margin-top:16px;">Note
        <textarea id="sq-note" class="form-input" rows="2" style="display:block;margin-top:4px;width:100%;">${esc(s.note || '')}</textarea>
      </label>

      <div style="display:flex;gap:8px;justify-content:space-between;margin-top:16px;flex-wrap:wrap;">
        ${_sel === 'new' ? '<span></span>' : '<button type="button" class="btn btn-danger btn-sm" id="sq-elimina">Elimina squadra</button>'}
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-secondary btn-sm" id="sq-annulla">Annulla</button>
          <button type="button" class="btn btn-primary btn-sm" id="sq-salva">Salva squadra</button>
        </div>
      </div>
    </div>
  `
  const inNome = document.getElementById('sq-nome')
  const cbAuto = document.getElementById('sq-nome-auto')
  const aggiornaNome = () => {
    if (!cbAuto.checked) return
    inNome.value = nomeDaCognomi([...box.querySelectorAll('#sq-componenti [data-operatore]:checked')].map(el => profiloDi(el.dataset.operatore)))
  }
  cbAuto.addEventListener('change', () => { inNome.readOnly = cbAuto.checked; aggiornaNome(); if (!cbAuto.checked) inNome.focus() })
  document.getElementById('sq-componenti').addEventListener('change', aggiornaNome)
  aggiornaNome()
  document.getElementById('sq-cerca-op').addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase()
    box.querySelectorAll('#sq-componenti label[data-nome]').forEach(l => { l.style.display = !q || l.dataset.nome.includes(q) ? '' : 'none' })
  })
  const tbody = document.getElementById('sq-contratti')
  const aggiornaVuoto = () => { document.getElementById('sq-contratti-vuoto').style.display = tbody.children.length ? 'none' : '' }
  document.getElementById('sq-cerca-contr').addEventListener('input', e => {
    const parole = e.target.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    box.querySelectorAll('#sq-lista-contratti label[data-cerca]').forEach(l => {
      l.style.display = parole.every(w => l.dataset.cerca.includes(w)) ? '' : 'none'
    })
  })
  // Spunta = aggiunge una riga con le date; togli spunta = toglie le righe di quel contratto
  document.getElementById('sq-lista-contratti').addEventListener('change', e => {
    const cb = e.target.closest('[data-contratto]')
    if (!cb) return
    const id = cb.dataset.contratto
    const righeK = [...tbody.querySelectorAll('tr')].filter(tr => tr.querySelector('[data-f="contratto_id"]').value === id)
    if (cb.checked) {
      if (!righeK.length) tbody.insertAdjacentHTML('afterbegin', rigaContrattoHtml({ contratto_id: id }))
    } else {
      if (righeK.length > 1 && !confirm(`Questo contratto ha ${righeK.length} periodi: li tolgo tutti?`)) { cb.checked = true; return }
      righeK.forEach(tr => tr.remove())
    }
    aggiornaVuoto()
  })
  tbody.addEventListener('click', e => {
    if (!e.target.closest('[data-azione="togli"]')) return
    const tr = e.target.closest('tr')
    const id = tr.querySelector('[data-f="contratto_id"]').value
    tr.remove()
    const resta = [...tbody.querySelectorAll('[data-f="contratto_id"]')].some(i => i.value === id)
    const cb = box.querySelector(`#sq-lista-contratti [data-contratto="${id}"]`)
    if (cb && !resta) cb.checked = false
    aggiornaVuoto()
  })
  document.getElementById('sq-annulla').addEventListener('click', () => { if (_sel === 'new') _sel = null; renderLista(); renderDettaglio() })
  document.getElementById('sq-salva').addEventListener('click', e => salva(s, e.currentTarget))
  document.getElementById('sq-elimina')?.addEventListener('click', () => elimina(s))
}

function leggiForm() {
  const nome = document.getElementById('sq-nome').value.trim()
  const componenti = [...document.querySelectorAll('#sq-componenti [data-operatore]:checked')].map(el => el.dataset.operatore)
  const righe = [...document.querySelectorAll('#sq-contratti tr')].map(tr => {
    const v = f => tr.querySelector(`[data-f="${f}"]`).value.trim()
    return { id: tr.dataset.riga || null, contratto_id: v('contratto_id'), dal: v('dal'), al: v('al') || null, note: v('note') || null }
  })
  return {
    squadra: {
      nome,
      colore: document.getElementById('sq-colore').value,
      capo_squadra_id: document.getElementById('sq-capo').value || null,
      attiva: document.getElementById('sq-attiva').checked,
      note: document.getElementById('sq-note').value.trim() || null,
    },
    componenti, righe,
  }
}

function valida({ squadra, righe }) {
  if (!squadra.nome) return document.getElementById('sq-nome-auto')?.checked
    ? 'Spunta almeno un componente (il nome si forma dai cognomi) o scrivi un nome a mano'
    : 'Dai un nome alla squadra'
  for (const r of righe) {
    if (!r.contratto_id) return 'Scegli il contratto in ogni riga (o toglila)'
    if (!r.dal) return 'Ogni assegnazione deve avere la data "dal"'
    if (r.al && r.al < r.dal) return 'La data "al" non può essere prima di "dal"'
  }
  // Stesso contratto due volte con periodi sovrapposti
  for (let i = 0; i < righe.length; i++) for (let j = i + 1; j < righe.length; j++) {
    const a = righe[i], b = righe[j]
    if (a.contratto_id !== b.contratto_id) continue
    if ((a.al || '9999') >= b.dal && (b.al || '9999') >= a.dal) return 'Lo stesso contratto ha due periodi che si sovrappongono'
  }
  return null
}

async function salva(s, btn) {
  const dati = leggiForm()
  const err = valida(dati)
  if (err) { showToast(err, 'error'); return }
  btn.disabled = true
  try {
    let id = s.id
    if (id) {
      const { error } = await supabase.from('squadre').update(dati.squadra).eq('id', id)
      if (error) throw error
    } else {
      const { data, error } = await supabase.from('squadre').insert(dati.squadra).select('id').single()
      if (error) throw error
      id = data.id
    }

    // Componenti: differenza tra prima e dopo
    const prima = new Set((s.squadre_operatori || []).map(o => o.operatore_id))
    const dopo = new Set(dati.componenti)
    const via = [...prima].filter(x => !dopo.has(x))
    const nuovi = [...dopo].filter(x => !prima.has(x))
    if (via.length) {
      const { error } = await supabase.from('squadre_operatori').delete().eq('squadra_id', id).in('operatore_id', via)
      if (error) throw error
    }
    if (nuovi.length) {
      const { error } = await supabase.from('squadre_operatori').insert(nuovi.map(operatore_id => ({ squadra_id: id, operatore_id })))
      if (error) throw error
    }

    // Contratti: aggiorna le righe esistenti, inserisce le nuove, cancella le tolte
    const tenute = new Set(dati.righe.filter(r => r.id).map(r => r.id))
    const tolte = (s.squadre_contratti || []).map(r => r.id).filter(x => !tenute.has(x))
    if (tolte.length) {
      const { error } = await supabase.from('squadre_contratti').delete().in('id', tolte)
      if (error) throw error
    }
    for (const r of dati.righe.filter(r => r.id)) {
      const { id: rid, ...campi } = r
      const { error } = await supabase.from('squadre_contratti').update(campi).eq('id', rid)
      if (error) throw error
    }
    const nuove = dati.righe.filter(r => !r.id).map(({ id: _, ...campi }) => ({ ...campi, squadra_id: id }))
    if (nuove.length) {
      const { error } = await supabase.from('squadre_contratti').insert(nuove)
      if (error) throw error
    }

    showToast('Squadra salvata', 'success')
    _sel = id
    await carica()
  } catch (e) {
    console.error(e)
    showToast(/una_squadra/.test(e.message || '') ? 'Un operatore scelto è già in un\'altra squadra' : /squadre_nome_uq|duplicate/.test(e.message || '') ? 'Esiste già una squadra con questo nome' : 'Errore salvataggio squadra', 'error')
  } finally {
    btn.disabled = false
  }
}

async function elimina(s) {
  // I fogli ore della squadra puntano alla squadra e non possono restare senza
  // squadra né operatore (check fogli_ore_operatore_o_squadra): quelli stampati
  // o importati sono storico e bloccano l'eliminazione; quelli annullati si tolgono.
  const { data: fogli, error: errFogli } = await supabase.from('fogli_ore')
    .select('id, stato').eq('squadra_id', s.id)
  if (errFogli && !/squadra_id/.test(errFogli.message || '')) { console.error(errFogli); showToast('Errore lettura fogli ore', 'error'); return }
  let annullati = (fogli || []).filter(f => f.stato === 'annullato').map(f => f.id)
  let bloccanti = (fogli || []).filter(f => f.stato !== 'annullato').length
  if (annullati.length) {
    // un foglio annullato con ore già registrate è storico anche lui
    const { data: ore, error: errOre } = await supabase.from('ore_rendicontate')
      .select('foglio_id').in('foglio_id', annullati)
    if (errOre) { console.error(errOre); showToast('Errore lettura ore rendicontate', 'error'); return }
    const conOre = new Set((ore || []).map(o => o.foglio_id))
    bloccanti += conOre.size
    annullati = annullati.filter(id => !conOre.has(id))
  }

  if (bloccanti) {
    const msg = `La squadra "${s.nome}" non si può eliminare: ha ${bloccanti} ${bloccanti === 1 ? 'foglio ore stampato o importato' : 'fogli ore stampati o importati'}, che vanno conservati.`
    if (!s.attiva) { alert(msg + '\n\nLa squadra è già disattivata: non compare nelle scelte e nell\'agenda.'); return }
    if (!confirm(msg + '\n\nVuoi disattivarla? Non comparirà più nelle scelte e nell\'agenda, ma i fogli ore restano.')) return
    const { error } = await supabase.from('squadre').update({ attiva: false }).eq('id', s.id)
    if (error) { console.error(error); showToast('Errore disattivazione', 'error'); return }
    showToast('Squadra disattivata', 'success')
    await carica()
    return
  }

  const extra = annullati.length ? ` Verranno eliminati anche ${annullati.length === 1 ? '1 foglio ore annullato' : annullati.length + ' fogli ore annullati'}.` : ''
  if (!confirm(`Eliminare la squadra "${s.nome}"? Le assegnazioni ai contratti vengono tolte; gli interventi in agenda restano senza squadra.${extra}`)) return
  if (annullati.length) {
    const { error } = await supabase.from('fogli_ore').delete().in('id', annullati)
    if (error) { console.error(error); showToast('Errore eliminazione fogli annullati', 'error'); return }
  }
  const { error } = await supabase.from('squadre').delete().eq('id', s.id)
  if (error) {
    console.error(error)
    showToast(error.code === '23514' ? 'La squadra ha fogli ore collegati: non si può eliminare, disattivala' : 'Errore eliminazione', 'error')
    return
  }
  showToast('Squadra eliminata', 'success')
  _sel = null
  await carica()
}

// Squadre assegnate a un contratto (per il modal Contratti, sola lettura)
export async function squadreDelContratto(contrattoId) {
  const { data, error } = await supabase.from('squadre_contratti')
    .select('id, dal, al, note, squadre(nome, colore)')
    .eq('contratto_id', contrattoId)
    .order('dal', { ascending: false })
  if (error) return null
  return (data || []).map(r => ({ ...r, stato: statoPeriodo(r) }))
}

export function initSquadre() {
  render()
  // Ricarica quando si apre la sezione
  document.querySelectorAll('a[data-target="squadre"], [data-sheet-target="squadre"]').forEach(a =>
    a.addEventListener('click', () => carica()))
  carica()
}
