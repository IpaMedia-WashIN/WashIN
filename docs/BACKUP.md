# Backup automatico di Supabase su GitHub

Il workflow `.github/workflows/backup-supabase.yml` ogni notte (01:30 UTC, cioè
02:30 in Italia d'inverno e 03:30 d'estate) salva una copia del progetto
Supabase **WashIN Prj** come artifact di GitHub Actions, **cifrata** con una
passphrase che conosci solo tu. Si può anche lanciare a mano da
**Actions → Backup Supabase → Run workflow**.

## Cosa copre e cosa no

| Incluso | Non incluso |
| --- | --- |
| Database: ruoli, schema (tabelle, viste, funzioni, trigger, policy RLS), tutti i dati, compresi `auth.users` (account e password cifrate) e `storage.objects` | Impostazioni del progetto: Auth (URL di redirect, SMTP, provider), chiavi API, JWT secret |
| Storage: tutti i bucket (buste paga, documenti HR, documenti veicoli, avatar...) con i loro file | Segreti delle edge functions (vanno reimpostati a mano) |
| Elenco bucket con le loro impostazioni (pubblico/privato, limiti) | Edge functions deployate: il codice è già nel repo in `supabase/functions/`, ma se una versione è stata deployata senza commit non è coperta |
| | Log, statistiche, cron/webhook configurati da dashboard fuori dal DB |

Ogni backup resta disponibile **90 giorni** (massimo concesso da GitHub per
gli artifact), poi viene cancellato da solo: c'è sempre una rotazione di circa
90 copie giornaliere.

## Perché è cifrato

Il repository è pubblico: chiunque abbia un account GitHub può scaricare gli
artifact di un repo pubblico. Per questo l'archivio viene cifrato con GPG
(AES256) prima di uscire dal runner. Senza la passphrase il file è inutile.
**Se perdi la passphrase, i backup non si possono più aprire**: salvala in un
password manager.

## Configurazione (una volta sola)

In GitHub: **Settings → Secrets and variables → Actions → New repository secret**.
Crea questi 4 segreti:

| Nome | Dove trovarlo |
| --- | --- |
| `SUPABASE_DB_URL` | Dashboard Supabase → progetto WashIN Prj → **Connect** → *Session pooler* → copia la connection string e sostituisci `[YOUR-PASSWORD]` con la password del database. Usa il **Session pooler** (porta 5432), non la connessione diretta: i runner GitHub non hanno IPv6. Se la password ha caratteri speciali (`@`, `#`, `/`, `:`...) vanno codificati (es. `@` → `%40`), oppure reimposta una password solo alfanumerica in *Database → Settings*. |
| `SUPABASE_URL` | `https://yqpcltyumzytqwrstuvv.supabase.co` |
| `SUPABASE_SECRET_KEY` | Dashboard → *Project Settings → API Keys* → una chiave **secret** (`sb_secret_...`), oppure nella scheda *Legacy* la chiave `service_role`. Serve per leggere i bucket privati. |
| `BACKUP_PASSPHRASE` | Una passphrase lunga inventata da te (es. 5-6 parole a caso). Conservala in un password manager. |

Poi vai in **Actions → Backup Supabase → Run workflow** per fare subito un
primo backup e controllare che finisca in verde.

### Da sapere

- Se un backup fallisce, GitHub manda un'email a chi ha modificato per ultimo
  il workflow schedulato.
- GitHub sospende i workflow schedulati dei repo pubblici dopo **60 giorni
  senza commit**. Se succede, riattivalo da *Actions → Backup Supabase →
  Enable workflow*.
- Gli artifact dei repo pubblici non consumano la quota di storage di Actions.

## Scaricare e aprire un backup

1. **Actions → Backup Supabase** → apri un'esecuzione → in fondo, sezione
   *Artifacts* → scarica `washin-backup-AAAA-MM-GG_HHMM` (è uno zip che
   contiene il file `.tar.gz.gpg`).
2. Decifra ed estrai (serve `gpg`, già presente su Linux/macOS con Homebrew,
   su Windows con Gpg4win o WSL):

   ```sh
   unzip washin-backup-*.zip
   gpg -d washin-backup-*.tar.gz.gpg > backup.tar.gz   # chiede la passphrase
   mkdir backup && tar -xzf backup.tar.gz -C backup
   ```

   Dentro trovi:
   - `db/roles.sql`, `db/schema.sql`, `db/data.sql`
   - `storage/<bucket>/...` tutti i file, più `storage/manifest.json`
   - `storage.mjs` lo script per ricaricare i file
   - `INFO.txt` con data e commit

## Ripristino

Il ripristino va fatto **su un progetto Supabase nuovo e vuoto** (o
comunque sapendo che sovrascrive): mai alla cieca sul progetto in produzione.

### Database

Serve `psql` (PostgreSQL client) e la connection string del progetto di
destinazione (*Connect → Session pooler*):

```sh
psql \
  --single-transaction \
  --variable ON_ERROR_STOP=1 \
  --file backup/db/roles.sql \
  --file backup/db/schema.sql \
  --command 'SET session_replication_role = replica' \
  --file backup/db/data.sql \
  --dbname "postgresql://postgres.<ref-nuovo>:<password>@<host-pooler>:5432/postgres"
```

`session_replication_role = replica` disattiva i trigger durante il
caricamento dei dati, così non si generano duplicati o ricalcoli.

### File dello Storage

Con Node 20 o superiore:

```sh
SUPABASE_URL=https://<ref-nuovo>.supabase.co \
SUPABASE_SECRET_KEY=<chiave secret del progetto nuovo> \
node backup/storage.mjs upload backup/storage
```

Crea i bucket mancanti con le stesse impostazioni e ricarica tutti i file
(sovrascrive quelli con lo stesso percorso). Va eseguito **dopo** il
ripristino del database.

### Il resto, a mano

- Deploy delle edge functions dal repo: `supabase functions deploy --project-ref <ref-nuovo>`
  e reimpostare i loro segreti.
- Impostazioni Auth (Site URL, redirect, SMTP) come nel progetto originale.
- Aggiornare URL e chiave publishable in `washin/js/config.js`.

## File coinvolti

- `.github/workflows/backup-supabase.yml` il workflow
- `scripts/backup/storage.mjs` download/upload dei file dello Storage (senza dipendenze)
