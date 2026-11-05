# ECCO Procurement Intelligence

### Raw Material Forecasting & Procurement Optimization

**ECCO Procurement Intelligence** is a full-stack procurement analytics platform developed as part of the ECCO Shoes internship project. It brings together historical procurement analytics, supplier performance monitoring, SKU-level analysis, forecasting evaluation, ETL pipeline management, and data quality monitoring into a unified web application.

---

## 1. Project Overview

ECCO Procurement Intelligence is designed to support procurement analysis and data-driven decision-making through a centralized web application.

The platform integrates a **React-based frontend**, a **Python FastAPI backend**, and a **PostgreSQL database** to provide insights into historical procurement activities.

### Key Capabilities

- Historical procurement performance analysis.
- Supplier information and performance monitoring.
- SKU-level demand and purchase gap analysis.
- Historical forecasting performance evaluation.
- Procurement recommendations and risk analysis.
- ETL pipeline management and execution monitoring.
- Data source and destination management.
- Data quality rules and validation monitoring.
- Audit log tracking and API diagnostics.

**Data Scope:** Procurement analysis covers historical data from January 2020 through December 2024. The application is intended for historical analytics and decision support, not as a live inventory, purchasing, or order-management system.

---

## 2. Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite |
| Styling | Tailwind CSS v4 |
| Routing | React Router v7 |
| Visualization | Recharts |
| Icons | Lucide Icons |
| Backend | Python, FastAPI |
| Data Validation | Pydantic |
| ORM | SQLAlchemy |
| Database | PostgreSQL |
| Database Driver | Psycopg 3 |
| Version Control | Git, GitHub |

---

## 3. System Architecture

The application follows a three-tier architecture consisting of a frontend presentation layer, a backend API layer, and a relational database layer.

```text
┌─────────────────────────────────────────┐
│          FRONTEND LAYER                 │
│                                         │
│          React + TypeScript             │
│          Vite + Tailwind CSS            │
│                                         │
│          Development Port: 5173         │
└────────────────────┬────────────────────┘
                     │
                     │ HTTP / JSON
                     ▼
┌─────────────────────────────────────────┐
│          BACKEND LAYER                  │
│                                         │
│          Python + FastAPI               │
│                                         │
│          Development Port: 8000         │
│                                         │
│          Procurement APIs               │
│          ETL Pipeline APIs               │
│          Data Quality APIs               │
│          Analytics APIs                  │
└────────────────────┬────────────────────┘
                     │
                     │ SQLAlchemy / Psycopg
                     ▼
┌─────────────────────────────────────────┐
│          DATABASE LAYER                 │
│                                         │
│          PostgreSQL                     │
│          Default Port: 5432             │
│                                         │
│          Procurement Data               │
│          Supplier Data                  │
│          SKU Data                       │
│          Pipeline Metadata               │
│          Audit & Validation Records     │
└─────────────────────────────────────────┘
```

---

## 4. Main Application Modules

### 4.1 Dashboard

- Procurement overview and key performance indicators.
- Historical procurement insights.
- Summary of supplier and SKU performance.

### 4.2 Suppliers

- Supplier information and performance analysis.
- Historical supplier metrics.
- Supplier-related procurement insights.

### 4.3 SKUs

- SKU-level historical demand and purchase analysis.
- Procurement quantity differences.
- Forecasting metrics associated with individual SKUs.

### 4.4 Purchases

- Historical purchase records.
- Procurement transaction analysis.
- Historical purchasing trends.

### 4.5 Forecasting

- Forecast model performance comparison.
- Historical forecasting accuracy metrics.
- SKU-level forecasting evaluation.

### 4.6 Recommendations

- Historical procurement gap and risk analysis.
- Decision-support recommendations.
- Insights to support procurement review and planning.

### 4.7 API Diagnostics & Data Quality

- Backend connectivity checks.
- API endpoint availability monitoring.
- ETL pipeline monitoring.
- Data source and destination management.
- Data quality rules and validation records.
- Audit log visibility.

---

## 5. Project Structure

```text
ecco-procurement/
│
├── backend/
│   ├── main.py
│   ├── database.py
│   ├── commodities_api.py
│   ├── procurement_analytics.py
│   └── requirements.txt
│
├── src/
│   ├── components/
│   │   └── navigation/
│   │
│   ├── features/
│   │   ├── dashboard/
│   │   ├── diagnostics/
│   │   ├── forecasts/
│   │   ├── purchases/
│   │   ├── recommendations/
│   │   ├── skus/
│   │   └── suppliers/
│   │
│   ├── services/
│   ├── types/
│   ├── app/
│   └── main.tsx
│
├── public/
│
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
└── README.md
```

---

## 6. Prerequisites

Ensure the following software is installed before setting up the application.

| Software | Requirement |
|---|---|
| Node.js | Required |
| npm | Required |
| Python | 3.10 or later |
| PostgreSQL | Required |
| Git | Required |

A PostgreSQL database named `ecco_procurement` is expected.

**Database Note:** The application includes SQLAlchemy models for the ETL-related tables. The procurement tables and their historical data must also be provisioned in PostgreSQL. The repository does not include a local database file or a complete historical database export.

---

## 7. Installation & Setup

Follow these steps to configure and run the application locally.

### Step 1: Clone the Repository

```bash
git clone https://github.com/nithinisaimg/ecco-procurement-Copy.git

cd ecco-procurement-Copy
```

### Step 2: Configure the Frontend

Create a local `.env` file in the project root using `.env.example` as a reference.

Configure the API base URL:

```env
VITE_API_BASE_URL=http://localhost:8000
```

Install frontend dependencies:

```bash
npm install
```

### Step 3: Configure the Backend

Navigate to the backend directory:

```bash
cd backend
```

Create a Python virtual environment:

```bash
python -m venv .venv
```

Activate the virtual environment on Windows PowerShell:

```powershell
.venv\Scripts\Activate.ps1
```

Install backend dependencies:

```bash
python -m pip install -r requirements.txt
```

### Step 4: Configure PostgreSQL

Ensure that PostgreSQL is running and that the `ecco_procurement` database has been created and populated with the required tables.

Configure the database credentials using Windows PowerShell environment variables:

```powershell
$env:DB_USER = "postgres"
$env:DB_PASSWORD = "YOUR_DATABASE_PASSWORD"
$env:DB_HOST = "localhost"
$env:DB_PORT = "5432"
$env:DB_NAME = "ecco_procurement"
```

Alternatively, configure a `DATABASE_URL` environment variable if supported by the backend configuration.

**Security:** Never commit database passwords, connection strings, or other sensitive credentials to version control.

### Step 5: Start the Backend Server

From the `backend` directory, run:

```bash
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

Backend URL:

```text
http://127.0.0.1:8000
```

Interactive API documentation:

```text
http://127.0.0.1:8000/docs
```

### Step 6: Start the Frontend Server

Open a separate terminal and navigate to the project root directory.

Run:

```bash
npm run dev
```

Frontend URL:

```text
http://localhost:5173
```

The application should now be accessible through your browser.

---

## 8. API Overview

The FastAPI backend exposes REST endpoints covering procurement analytics, ETL pipeline management, data quality, and system diagnostics.

| API Area | Example Endpoints |
|---|---|
| Health | `/api/v1/health` |
| Procurement | `/api/v1/procurement/overview` |
| Pipeline Management | `/api/v1/pipelines` |
| Pipeline Execution | `/api/v1/pipelines/{id}/execute` |
| Pipeline Runs | `/api/v1/pipeline-runs` |
| Data Sources | `/api/v1/sources` |
| Data Destinations | `/api/v1/destinations` |
| Data Quality Rules | `/api/v1/data-quality/rules` |
| Data Quality Validations | `/api/v1/data-quality/validations` |
| Audit Logs | `/api/v1/logs/audit` |
| Commodities | `/api/commodities` |

For complete endpoint definitions, request parameters, response schemas, and interactive testing, refer to the FastAPI Swagger documentation:

**http://127.0.0.1:8000/docs**

---

## 9. Build & Verification

Use the following commands to verify the frontend, backend, and database connectivity.

### Frontend Production Build

From the project root:

```bash
npm run build
```

### Backend Syntax Verification

From the backend directory:

```bash
python -m compileall -q main.py database.py commodities_api.py procurement_analytics.py
```

### Database Connection Verification

From the backend directory:

```bash
python -c "import database; print(database.check_database_connection())"
```

These checks help verify frontend compilation, backend Python syntax, and database connectivity.

---

## 10. Data Scope & Limitations

The following considerations define the scope of the application:

1. **Historical Data:** Procurement analysis is based on historical data covering January 2020 through December 2024.

2. **Forecasting:** Forecasting pages display historical model performance and evaluation metrics. These metrics should not be interpreted as guaranteed future forecasts.

3. **Recommendations:** Recommendations are analytical decision-support outputs and do not automatically approve or execute purchases.

4. **Data Availability:** Supplier and SKU fields unavailable in the underlying dataset may be displayed as unclassified or unavailable.

5. **Pipeline Metadata:** Pipeline metadata tables may initially be empty until pipelines and validation records are configured.

6. **Database Provisioning:** A successful backend connection does not necessarily indicate that all historical procurement data has been loaded.

7. **Live Operations:** The application does not claim to provide live supplier inventory, purchase-order execution, or real-time purchasing functionality.

---

## 11. Security & Configuration

The project follows basic security and configuration practices:

- Environment files containing credentials are excluded through `.gitignore`.
- `.env.example` provides frontend configuration guidance.
- Database credentials are supplied through local environment variables.
- Local database files, Python caches, and backup files are excluded from version control.
- Sensitive configuration values should never be committed to the repository.

---

## 12. Project Objective

The primary objective of ECCO Procurement Intelligence is to demonstrate how historical procurement data, forecasting evaluation, supplier analysis, and data engineering workflows can be integrated into a unified application.

The project combines multiple aspects of software development and data engineering, including:

- Frontend application development.
- REST API development and integration.
- Relational database management.
- Historical procurement analytics.
- Forecasting performance evaluation.
- ETL pipeline management.
- Data quality monitoring.

By integrating these capabilities, the platform provides a centralized environment for exploring historical procurement data and supporting informed procurement decisions.

---

## Project Information

| Attribute | Details |
|---|---|
| Project Name | ECCO Procurement Intelligence |
| Domain | Data Engineering / Procurement Analytics |
| Frontend | React + TypeScript |
| Backend | Python + FastAPI |
| Database | PostgreSQL |
| Repository | [ecco-procurement-Copy](
