# Tsekpoint Backend API (Step 1)

Node.js + Express + MySQL backend for **Tsekpoint: A Multi-Platform Digital Citation System for Vehicle Violation Management in the Municipality of San Fabian**.

## Quick Setup (WAMP / MySQL)

1. Start **WAMP Server** (ensure `wampmysqld` is running on `127.0.0.1:3306`).
2. Copy `.env.example` to `.env` and update `DB_USER` / `DB_PASSWORD` / `JWT_SECRET` if needed.
3. Install dependencies:
   ```powershell
   npm.cmd install
   ```
4. Create schema, seed all **20 Appendix C violations**, and seed dev accounts:
   ```powershell
   npm.cmd run db:init
   ```
   Default dev accounts (password `Tsekpoint@2026`):
   - `enforcer1` (`enforcer`)
   - `admin1` (`police_admin`)
   - `treasurer1` (`treasurer`)
5. Start the API server:
   ```powershell
   npm.cmd run dev
   ```
6. Run unit tests (no live MySQL required):
   ```powershell
   npm.cmd test
   ```
