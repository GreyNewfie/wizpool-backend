# Wizpool Backend

The backend engine for Wizpool, a sports pool management application. Built with Node.js, Express, and TypeScript, it handles sports data aggregation, pool logic, and user invitations.

## 🚀 Tech Stack

- **Framework:** [Express.js](https://expressjs.com/)
- **Language:** [TypeScript](https://www.typescriptlang.org/)
- **Database:** [Supabase](https://supabase.com/) (PostgreSQL)
- **Authentication:** [Clerk](https://clerk.com/)
- **Deployment:** [Vercel](https://vercel.com/)

## ✨ Key Features

- **Sports Data Aggregation:** Fetches real-time standings for NBA, NFL, and MLB from external APIs.
- **Smart Caching:** Implements a 1-hour cache in Supabase for league data to optimize performance and reduce API costs.
- **Pool Management:** Handles pool creation, player drafts, and scoring logic.
- **Invitation System:** Securely manages pool invitations using Clerk integration.
- **Type Safety:** Comprehensive TypeScript definitions for all data models and API responses.

## 📁 Project Structure

```text
api/               # Vercel serverless entry point
data/              # Static team catalogs and fallbacks
routers/           # Express route handlers (NBA, NFL, MLB, Pools, etc.)
services/          # Business logic, data processing, and external API services
types/             # TypeScript interfaces and types
db.ts              # Supabase client configuration
```

## 🛠️ Getting Started

### Prerequisites

- Node.js (v18+)
- npm or yarn
- Vercel CLI (optional, for local development)

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/your-username/wizpool-backend.git
   cd wizpool-backend
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Configure Environment Variables:
   Create a `.env` file in the root directory and add the following:

   ```env
   # Supabase
   SUPABASE_URL=your_supabase_url
   SUPABASE_ANON_KEY=your_supabase_anon_key
   SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key

   # Clerk
   CLERK_SECRET_KEY=your_clerk_secret_key
   CLERK_PUBLISHABLE_KEY=your_clerk_publishable_key

   # Sports APIs (Example URLs)
   NBA_API_URL=https://api.example.com/nba/standings/{SEASON}
   NFL_API_URL=https://api.example.com/nfl/standings/{SEASON}
   MLB_API_URL=https://api.example.com/mlb/standings/{SEASON}
   ```

### Running Locally

```bash
# Start development server using Vercel CLI
npm run dev

# Or using standard node
npm start
```

## 🛰️ API Endpoints

| Endpoint                  | Description                                          |
| :------------------------ | :--------------------------------------------------- |
| `GET /api/nba_data`       | Current NBA standings and team data                  |
| `GET /api/nfl_data`       | Current NFL standings and team data                  |
| `GET /api/mlb_data`       | Current MLB standings and team data                  |
| `GET /api/pools`          | List and manage user pools                           |
| `GET /api/complete_pools` | Detailed pool data including participants and scores |
| `POST /api/invitations`   | Create and manage pool invitations                   |

## 📦 Deployment

This project is optimized for deployment on **Vercel**.

```bash
vercel deploy --prod
```

## 📄 License

This project is licensed under the ISC License.
