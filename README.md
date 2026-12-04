# Unwrapped

Drop a Spotify playlist you own — or use your top tracks — to generate a shareable report that flags likely AI tracks and estimates royalty economics.

## Hosting

Primary target: **Cloudflare Workers Free** + **D1** (`wrapped-reports`).

**Live:** https://unwrapped.nbietz.workers.dev

| Path | Command |
| --- | --- |
| Local Next.js | `npm run dev -- --port 3456 --hostname 127.0.0.1` |
| Local vinext (Workers) | `npm run dev:vinext` |
| Build Worker | `npm run build:vinext` |
| Deploy Worker | `npm run deploy:vinext` |

Reports live in D1 with a **7-day TTL**. On Workers Free, rights matching runs in **small batches**: Spotify `GET /albums/{id}` for P-lines (`MAX_SPOTIFY_ALBUM_FETCHES=8`, D1 `album_cache`), MusicBrainz/MLC (`MAX_NETWORK_RIGHTS_LOOKUPS=3`, D1 `isrc_cache`), then **Credits.fm** per-ISRC lookups when publishing is still unmatched (`MAX_CREDITS_FM_LOOKUPS=3`, D1 `credits_cache`, 7-day negative TTL). Optional `CREDITS_FM_API_KEY` (`x-api-key`) raises Credits.fm from 15/min to 300/min. Spotify Development Mode removed batch `/albums?ids=` / `/tracks?ids=` (403) and the album `label` field — we use individual album fetches and copyrights. The report page polls `/api/reports/:id/enrich` until matching finishes.

## Quick start (sample)

```bash
npm install --legacy-peer-deps
npm run dev:vinext
```

Open the printed local URL and click **Try sample Wrapped** (no Spotify keys required).

### Live Spotify (Authorization Code)

1. Create/configure a [Spotify Developer](https://developer.spotify.com/dashboard) app
2. Register redirect URIs:
   - `http://127.0.0.1:3456/api/auth/callback` (local Next)
   - `http://127.0.0.1:3001/api/auth/callback` (local vinext default port)
   - `https://unwrapped.nbietz.workers.dev/api/auth/callback` (deployed)
3. Set secrets / env:

```env
SPOTIFY_CLIENT_ID=...
SPOTIFY_CLIENT_SECRET=...
SPOTIFY_REDIRECT_URI=https://unwrapped.nbietz.workers.dev/api/auth/callback
MAX_NETWORK_RIGHTS_LOOKUPS=3
MAX_CREDITS_FM_LOOKUPS=3
# CREDITS_FM_API_KEY=cfm_...   # optional; raises Credits.fm rate limit
```

Deploy secrets with Wrangler/`cf` after first deploy, e.g.:

```bash
npx wrangler secret put SPOTIFY_CLIENT_ID --name unwrapped
npx wrangler secret put SPOTIFY_CLIENT_SECRET --name unwrapped
npx wrangler secret put SPOTIFY_REDIRECT_URI --name unwrapped
# npx wrangler secret put CREDITS_FM_API_KEY --name unwrapped
```

Scopes: `playlist-read-private`, `playlist-read-collaborative`, `user-top-read`.

### D1 schema

```bash
npx wrangler d1 execute wrapped-reports --remote --file=./migrations/0001_init.sql
npx wrangler d1 execute wrapped-reports --remote --file=./migrations/0002_album_cache.sql
npx wrangler d1 execute wrapped-reports --remote --file=./migrations/0003_credits_cache.sql
npx wrangler d1 execute wrapped-reports --local --file=./migrations/0001_init.sql
npx wrangler d1 execute wrapped-reports --local --file=./migrations/0002_album_cache.sql
npx wrangler d1 execute wrapped-reports --local --file=./migrations/0003_credits_cache.sql
```

## Free-tier notes

- Workers Free: ~10 ms CPU and 50 external subrequests per request
- Sample Wrapped: fixtures only (no network rights)
- Top tracks / owned playlist: up to 8 individual Spotify album P-line fetches + ~3 MusicBrainz/MLC + ~3 Credits.fm lookups per enrich request; client polls until done; album / ISRC / Credits.fm results cached in D1
- Blocked Spotify-generated playlists (`37i9dQZEVX…`) automatically fall back to top tracks when connected
- Keep `MAX_NETWORK_RIGHTS_LOOKUPS` / `MAX_CREDITS_FM_LOOKUPS` / `MAX_SPOTIFY_ALBUM_FETCHES` small on Free; raise cautiously on Paid
