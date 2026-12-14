// Backup / ripristino dei file dello Storage Supabase (buste paga, documenti HR,
// documenti veicoli, avatar...). Nessuna dipendenza: solo Node 20+ (fetch).
//
//   node scripts/backup/storage.mjs download <cartella>   scarica tutti i bucket
//   node scripts/backup/storage.mjs upload   <cartella>   ricarica i file (upsert)
//
// Variabili d'ambiente richieste:
//   SUPABASE_URL          es. https://<ref>.supabase.co
//   SUPABASE_SECRET_KEY   chiave secret (sb_secret_...) o service_role: legge
//                         anche i bucket privati. MAI nel codice, solo nei segreti.

import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'

const [mode, dir] = process.argv.slice(2)
const URL_BASE = (process.env.SUPABASE_URL || '').replace(/\/$/, '')
const KEY = process.env.SUPABASE_SECRET_KEY || ''
if (!['download', 'upload'].includes(mode) || !dir || !URL_BASE || !KEY) {
  console.error('Uso: SUPABASE_URL=... SUPABASE_SECRET_KEY=... node storage.mjs download|upload <cartella>')
  process.exit(2)
}

const headers = { apikey: KEY, Authorization: `Bearer ${KEY}` }
const api = (p) => `${URL_BASE}/storage/v1${p}`
const encPath = (p) => p.split('/').map(encodeURIComponent).join('/')

async function req(path, opts = {}) {
  for (let tentativo = 1; ; tentativo++) {
    const res = await fetch(api(path), { ...opts, headers: { ...headers, ...(opts.headers || {}) } })
    if (res.ok) return res
    if (tentativo >= 3 || res.status < 500) {
      throw new Error(`${opts.method || 'GET'} ${path} -> ${res.status} ${await res.text()}`)
    }
    await new Promise((r) => setTimeout(r, 1000 * tentativo))
  }
}

async function listaRicorsiva(bucket, prefix = '') {
  const out = []
  for (let offset = 0; ; offset += 1000) {
    const res = await req(`/object/list/${encodeURIComponent(bucket)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
    })
    const items = await res.json()
    for (const it of items) {
      const full = prefix ? `${prefix}/${it.name}` : it.name
      if (it.id === null) out.push(...(await listaRicorsiva(bucket, full))) // cartella
      else out.push({ path: full, mimetype: it.metadata?.mimetype })
    }
    if (items.length < 1000) break
  }
  return out
}

async function download() {
  const buckets = await (await req('/bucket')).json()
  const manifest = { creato: new Date().toISOString(), buckets: [] }
  let totale = 0
  for (const b of buckets) {
    const files = await listaRicorsiva(b.id)
    manifest.buckets.push({ id: b.id, public: b.public, file_size_limit: b.file_size_limit, allowed_mime_types: b.allowed_mime_types, files })
    for (const f of files) {
      const res = await req(`/object/authenticated/${encodeURIComponent(b.id)}/${encPath(f.path)}`)
      const dest = join(dir, b.id, ...f.path.split('/'))
      await mkdir(dirname(dest), { recursive: true })
      await writeFile(dest, Buffer.from(await res.arrayBuffer()))
    }
    totale += files.length
    console.log(`bucket ${b.id}: ${files.length} file`)
  }
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(`Totale: ${buckets.length} bucket, ${totale} file`)
}

async function upload() {
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
  const esistenti = new Set((await (await req('/bucket')).json()).map((b) => b.id))
  for (const b of manifest.buckets) {
    if (!esistenti.has(b.id)) {
      await req('/bucket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: b.id, name: b.id, public: b.public, file_size_limit: b.file_size_limit, allowed_mime_types: b.allowed_mime_types }),
      })
      console.log(`creato bucket ${b.id}`)
    }
    let n = 0
    for (const f of b.files) {
      await req(`/object/${encodeURIComponent(b.id)}/${encPath(f.path)}`, {
        method: 'POST',
        headers: { 'x-upsert': 'true', 'Content-Type': f.mimetype || 'application/octet-stream' },
        body: await readFile(join(dir, b.id, ...f.path.split('/'))),
      })
      n++
    }
    console.log(`bucket ${b.id}: ${n} file ricaricati`)
  }
}

await (mode === 'download' ? download() : upload())
