<div align="center">

# 🚛 Fleet Management System

### Enterprise Fleet, Transport & Operations Platform

**Version 31.0.11** · Built for **Six Continental Group**

[![Node.js](https://img.shields.io/badge/Node.js-20.x-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=111827)](https://react.dev/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14%2B-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Material UI](https://img.shields.io/badge/Material_UI-v6-007FFF?logo=mui&logoColor=white)](https://mui.com/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![Status](https://img.shields.io/badge/Status-Active_Development-f59e0b)](#release-highlights)
[![License](https://img.shields.io/badge/License-Internal_Use_Only-8B0000)](#license--distribution)

A full-stack, role-based platform for managing **trucks, trailers, drivers, trips, compliance, road patrol, workshop maintenance, SHEQ, reporting, people, treasury, ICT operations, and group governance** from one system.

</div>

---

## ✨ Overview

The **Fleet Management System** replaces disconnected spreadsheets and standalone tools with one secure operational platform.

Drivers, Transport Coordinators, SHEQ officers, Workshop teams, Finance users, managers, and executives all sign in to the same application while seeing only the **companies, vehicles, records, dashboards, and actions relevant to their responsibilities**.

The system is designed around the full fleet lifecycle — from vehicle assignment and dispatch readiness to route execution, roadside monitoring, delivery tonnage, post-trip inspection, maintenance, compliance, and management reporting.

> **Core principle:** one fleet, one operational source of truth, role-aware access everywhere.

---

## 📸 GitHub Preview

### Operational flow

```mermaid
flowchart LR
    A[Truck + Trailer + Driver] --> B[Dispatch Readiness]
    B --> C[Start Journey]
    C --> D[Route / Road Patrol]
    D --> E[Border & Overstay Tracking]
    E --> F[Destination / Offloading]
    F --> G[Post-Trip Checklist]
    G -->|No issue| H[Ready for Next Trip]
    G -->|Defect found| I[Workshop Job Card]
    I --> J[SHEQ / Workshop Release]
    J --> H
```

### Platform architecture

```mermaid
flowchart TB
    U[Users & Roles] --> FE[React 18 + Vite Frontend]
    FE --> API[Node.js + Express API]
    API --> AUTH[JWT / RBAC / Company Scope]
    API --> DB[(PostgreSQL + Prisma)]
    API --> REDIS[(Redis + BullMQ)]
    API --> STORAGE[Supabase Storage / Local Storage]
    API --> MAIL[Microsoft 365 / SMTP]
    API --> REPORTS[Excel / DOCX / PDF Reports]
```

---

## 🚚 Key Fleet Capabilities

| Capability | Highlights |
|---|---|
| **Fleet Registry** | Trucks, trailers, drivers, complete-set matching, assignments, identity and operational status. |
| **Trip / Safari Management** | Journey lifecycle, routes, dispatch, loading, border movement, destination and completion tracking. |
| **Transport Coordinator Workspace** | Dedicated views for assigned trucks only, with My Trucks, Fines, Overstay, Fleet Reports and operational actions. |
| **Tonnage Control** | Mandatory loaded tonnes at journey start and offloaded tonnes at delivery, with automatic variance calculation. |
| **Compliance & Dispatch Readiness** | Expiry tracking, statutory/customs documents, verification and dispatch gating. |
| **Road Patrol** | Shift-driven patrol operations, GPS-linked inspections and structured roadside checklists. |
| **Overstay Tracking** | Dedicated register for fleet overstay events with truck-specific visibility and reporting. |
| **Fines, Mileage & Expenses** | Fleet intelligence scoped to the responsible coordinator's vehicles. |
| **Driver Performance** | Driver scorecards, trip history and post-trip vehicle condition reporting. |
| **Workshop Integration** | Defect queue, job cards, parts/labour, bulk job-card import and controlled vehicle release. |
| **SHEQ Integration** | Cases, safety observations, corrective actions, risk controls and escalation from fleet events. |
| **Reports & Exports** | Printable fleet reports plus Excel, DOCX and PDF generation. |

---

## 🧩 Modules

| Module | What it does |
|---|---|
| **Fleet & Transport** | Trucks, trailers, drivers, trips/safaris, routes, fuel, mileage, fines, overstay, road patrol, emergencies and Transport Coordinator workspaces. |
| **Compliance** | Statutory/customs compliance for trucks, trailers and drivers, including insurance, LATRA, COMESA, permits, carbon tax, expiry tracking, verification and renewal actions. |
| **SHEQ** | Incident/case management, SLA tracking, safety observations, toolbox talks, CAPA, patrol findings, permits to work, risk register and automatic fleet-event escalation. |
| **Workshop & Maintenance** | Defect queue, job cards, parts and labour, post-trip inspections, vehicle grounding and controlled release workflows. |
| **People & Payroll** | HR records, leave, attendance, advances/loans and payroll runs. |
| **Treasury** | Payment queues, verification and cash-flow operations. |
| **ICT Operations** | Asset/device management, IT tickets, knowledge base and legacy ticket migration. |
| **Governance** | Company administration, users, roles and permission scoping across the group. |
| **My Workspace** | A personal role-aware dashboard that brings together each user's queues, actions, notes and to-do items. |

### 🔐 Multi-company and role-based access

Every module respects **company scoping**. Users only see companies and records they are assigned to unless they have an explicitly group-wide role such as **Super Admin** or are configured with `allCompanies` access.

This same principle is applied inside fleet operations — for example, a Transport Coordinator's reports, fines, mileage, expenses and overstay views resolve only from trucks under that coordinator's current operational responsibility.

---

## 🛠 Tech Stack

### Backend — `backend/`

- **Node.js 22+** (ESM) + **Express**
- **PostgreSQL** via **Prisma ORM**
- **Redis + BullMQ** for background jobs and email queues *(optional; falls back to inline processing)*
- **JWT authentication** with access and refresh tokens
- **bcrypt** password hashing
- **Zod** request validation
- **Nodemailer** for SMTP / Microsoft 365 email
- **Supabase Storage** *(optional)* for media and uploaded files
- **ExcelJS**, **docx** and **pdfkit** for generated reports/templates
- **Pino** structured logging
- **Sentry** *(optional)* for error tracking
- **Vitest + Supertest** for backend testing

### Frontend — `frontend/`

- **React 18** + **Vite**
- **Material UI v6** + **Tailwind CSS** utilities
- **React Router v6**
- **Recharts** for dashboards and analytics
- **Axios** API client
- **Vitest + Testing Library** for frontend testing

---

## 📁 Project Structure

```text
fleet-management-system/
├── backend/
│   ├── prisma/                 # schema.prisma, migrations, seed scripts
│   ├── src/
│   │   ├── controllers/        # domain controllers: fleet, SHEQ, workshop, HR, etc.
│   │   ├── routes/             # routers + authentication/permission gates
│   │   ├── middleware/         # auth, RBAC, validation
│   │   ├── services/           # fleet identity, storage, notifications, business logic
│   │   └── utils/              # companyScope, ApiError, activity logs, exporters
│   └── tests/
├── frontend/
│   └── src/
│       ├── pages/              # module pages: fleet, SHEQ, HR, treasury, ICT, etc.
│       ├── components/         # shared UI, navigation and dashboard components
│       ├── context/            # Auth, Toast and ColorMode contexts
│       └── utils/              # permissions, module access and navigation helpers
└── README.md
```

---

## 🚀 Getting Started

### Prerequisites

Make sure the following are installed:

- **Node.js 22+**
- **PostgreSQL 14+**
- **Redis** *(optional — required only for background email/notification queues)*

### 1. Clone the repository

```bash
git clone <your-repo-url>
cd fleet-management-system
```

### 2. Install dependencies

```bash
cd backend
npm install

cd ../frontend
npm install
```

### 3. Configure environment files

From the project root:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

At minimum, configure `DATABASE_URL` and generate secure values for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.

### 4. Set up the database

```bash
cd backend
npm run prisma:generate
npm run prisma:migrate
npm run seed:all
```

`seed:all` loads the base data, RBAC configuration and demo data for the available modules.

### 5. Start development servers

**Terminal 1 — API**

```bash
cd backend
npm run dev
```

API: `http://localhost:4000`

**Terminal 2 — Web application**

```bash
cd frontend
npm run dev
```

Web: `http://localhost:5173`

The Vite development server proxies `/api` to the backend, so a separate local frontend API URL is not required.

---

## 🔑 Environment Variables

### `backend/.env`

| Variable | Purpose |
|---|---|
| `DATABASE_URL` / `DIRECT_URL` | PostgreSQL connection used by Prisma. |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Token-signing secrets. Use long random values in every real deployment. |
| `PORT` | Backend server port. |
| `CLIENT_URL` / `PUBLIC_APP_URL` | Trusted/public application URLs, including URLs embedded in Fleet QR codes. |
| `SMTP_*` | Outbound email settings. Microsoft 365 and Gmail SMTP are supported. |
| `REDIS_URL` | Optional Redis connection for background jobs and notifications. |
| `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` | Optional media/file storage through Supabase Storage. |
| `SENTRY_DSN` | Optional error tracking. |
| `LOGIN_MAX_ATTEMPTS` / `LOGIN_LOCK_MINUTES` | Brute-force lockout configuration. |

### `frontend/.env`

| Variable | Purpose |
|---|---|
| `VITE_API_URL` | Leave blank during local development to use the Vite `/api` proxy. |

> [!CAUTION]
> **Never commit real `.env` files or production secrets to GitHub.** Only `.env.example` templates should be tracked.

---

## 📜 Available Scripts

### Backend

Run from `backend/`:

| Script | Description |
|---|---|
| `npm run dev` | Start the API with nodemon / auto-restart. |
| `npm start` | Start the API in production mode. |
| `npm run prisma:migrate` | Create/apply a development migration. |
| `npm run prisma:deploy` | Apply migrations in production. |
| `npm run prisma:studio` | Open Prisma Studio. |
| `npm run seed:all` | Run the complete seed pipeline. |
| `npm test` | Run the backend Vitest suite. |

### Frontend

Run from `frontend/`:

| Script | Description |
|---|---|
| `npm run dev` | Start the Vite development server. |
| `npm run build` | Build the production application to `frontend/dist`. |
| `npm run preview` | Preview the production build locally. |
| `npm test` | Run the frontend Vitest suite. |

---

## 🧪 Testing

Both applications use **Vitest**.

```bash
cd backend && npm test
cd frontend && npm test
```

For backend API/integration tests, **Supertest** is used. Frontend component tests use **Testing Library**.

---

## 🐳 Deployment

Each application includes its own Docker configuration:

- **`backend/Dockerfile`** — Node 20 Alpine image; runs `prisma migrate deploy` on boot and starts the API on port `4000`.
- **`frontend/Dockerfile`** — multi-stage frontend build served through nginx on port `80`.
- **`frontend/nginx.conf`** — proxies `/api` requests to the backend, avoiding the need for a build-time frontend API URL.

A `docker-compose.yml` is not currently committed. The frontend and backend images are designed to run behind a shared reverse proxy/orchestrator alongside **PostgreSQL** and, optionally, **Redis**.

### Suggested production layout

```mermaid
flowchart LR
    Internet --> Proxy[Reverse Proxy / Load Balancer]
    Proxy --> Web[Frontend Container]
    Proxy --> API[Backend API Container]
    API --> DB[(PostgreSQL)]
    API --> Redis[(Redis - Optional)]
    API --> Storage[Supabase Storage - Optional]
    API --> SMTP[Microsoft 365 / SMTP]
```

---

## 🗺️ Important Fleet Routes

Examples of standalone Transport Coordinator pages introduced in recent releases:

```text
/fleet/my-trucks
/fleet/my-overstay
```

Additional TC navigation includes dedicated pages for **My Transport Desk, Fines and Fleet Reports**, keeping fleet workflows out of a single oversized dashboard.

---

## 🆕 Release Highlights

| Version | Highlight |
|---|---|
| **v31.0.3** | Journey tonnage simplified to one mandatory **loaded tonnes** entry when starting a journey, with validation against unit mistakes. |
| **v31.0.4** | Road Patrol became shift-driven with start/end shift, GPS and linked inspections. |
| **v31.0.5** | Added structured roadside inspection checklists and the focused Transport Coordinator workspace. |
| **v31.0.6** | Added printable **My Trucks** reports and temporary truck handovers between coordinators. |
| **v31.0.7** | Added truck/trailer/driver/safari context to SHEQ/service reports and mandatory **offloaded tonnes** at delivery. |
| **v31.0.8** | Introduced TC **Fleet Intelligence**, strictly scoped to trucks under each coordinator's operational responsibility. |
| **v31.0.9** | Added driver performance scorecards and mandatory post-trip condition inspections. |
| **v31.0.10** | Added dedicated Transport Coordinator navigation for My Transport Desk, My Trucks, Fines, Overstay and Fleet Reports. |
| **v31.0.11** | Converted TC functions into standalone routes and added the dedicated Overstay register. |
| **Workshop / Post-trip** | Added SHEQ-approved Job Card creation, bulk Excel/CSV Job Card import, automatic grounding for serious inspection failures and controlled SHEQ + Workshop release. |

---

## 🛡️ Security Notes

- Authentication uses **JWT access + refresh tokens**.
- Passwords are hashed using **bcrypt**.
- Request payloads are validated using **Zod**.
- Role and company permissions are enforced server-side.
- Login lockout settings are configurable to reduce brute-force attempts.
- Production secrets must be supplied through secure environment configuration and must never be committed to the repository.

---

## 🧭 Product Direction

The platform is evolving toward a single operational view of the complete fleet lifecycle:

**Fleet → Driver → Trip → Route → Compliance → Patrol → Delivery → Inspection → Workshop → Reporting**

Future improvements can continue to build on the same role-aware and company-scoped architecture without splitting operational data across separate systems.

---

## 🏢 Organisation

Developed for **Six Continental Group** as an internal enterprise operations platform.

### License & Distribution

> [!IMPORTANT]
> **Internal system — Six Continental Group. Not licensed for external distribution.**

---

<div align="center">

### Fleet Management System

**One platform. One fleet. One operational source of truth.**

</div>
