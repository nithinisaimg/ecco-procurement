ECCO Procurement Intelligence

Raw Material Forecasting & Procurement Optimization

A full-stack procurement intelligence platform developed for the ECCO Shoes internship project. The application brings together historical procurement analytics, supplier performance, SKU analysis, forecasting metrics, data pipeline management, and data quality monitoring.

1. Project Overview

ECCO Procurement Intelligence is designed to support procurement analysis and decision-making through a unified web application.

The platform combines a React-based frontend, a Python FastAPI backend, and a PostgreSQL database.

The application provides visibility into historical procurement performance, supplier information, purchase records, SKU-level demand and purchase gaps, forecasting metrics, recommendations, and ETL diagnostics.

Data scope: The procurement analysis covers historical data from January 2020 through December 2024. The application should not be interpreted as a live inventory, purchasing, or order-management system.

2. Technology Stack

Layer

Technologies

Frontend

React 19, TypeScript, Vite

Styling

Tailwind CSS v4

Routing

React Router v7

Visualization

Recharts

Icons

Lucide Icons

Backend

Python, FastAPI

Data validation

Pydantic

ORM

SQLAlchemy

Database

PostgreSQL

Database driver

Psycopg 3

Version control

Git, GitHub

3. Architecture

┌─────────────────────────────────────┐
│       React + TypeScript            │
│       Vite + Tailwind CSS           │
│       Frontend : 5173               │
└──────────────────┬──────────────────┘
                   │
                   │ HTTP / JSON
                   ▼
┌─────────────────────────────────────┐
│          Python FastAPI             │
│          Backend : 8000             │
│                                     │
│  Procurement APIs                   │
│  ETL Pipeline APIs                  │
│  Data Quality APIs                  │
│  Analytics APIs                     │
└──────────────────┬──────────────────┘
                   │
                   │ SQLAlchemy / Psycopg
                   ▼
┌─────────────────────────────────────┐
│          PostgreSQL                 │
│          Database : 5432            │
│                                     │
│  Procurement Data                   │
│  Supplier Data                      │
│  SKU Data                           │
│  Pipeline Metadata                  │
│  Audit and Validation Records       │
└─────────────────────────────────────┘

4. Main Application Modules

Dashboard

Procurement overview and key metrics.

Historical procurement insights.

Summary of supplier and SKU performance.

Suppliers

Supplier information and performance analysis.

Historical supplier metrics.

Supplier-related procurement insights.

SKUs

SKU-level historical demand and purchase analysis.

Procurement quantity differences.

Forecasting metrics associated with individual SKUs.

Purchases

Historical purchase records.

Procurement transaction analysis.

Forecasting

Forecast model performance comparison.

Historical forecasting accuracy metrics.

SKU-level forecasting evaluation.

Recommendations

Historical procurement gap-risk analysis.

Decision-support recommendations for procurement review.

API Diagnostics

Backend connectivity checks.

API endpoint availability.

Pipeline, data source, and destination monitoring.

Data quality rules and validation records.

Audit log visibility.

5. Project Structure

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
│   ├── features/
│   │   ├── dashboard/
│   │   ├── diagnostics/
│   │   ├── forecasts/
│   │   ├── purchases/
│   │   ├── recommendations/
│   │   ├── skus/
│   │   └── suppliers/
│   ├── services/
│   ├── types/
│   ├── app/
│   └── main.tsx
│
├── public/
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
└── README.md

6. Prerequisites

Install the following before running the project:

Node.js and npm

Python 3.10 or later

PostgreSQL

Git

A PostgreSQL database named ecco_procurement is expected.

Database note: The application code includes SQLAlchemy models for the ETL tables. The procurement tables and their historical data must also be provisioned in PostgreSQL. The repository does not include the local database file or a complete historical database export.

7. Installation and Setup

Step 1: Clone the repository

git clone https://github.com/nithinisaimg/ecco-procurement-Copy.git
cd ecco-procurement-Copy

Step 2: Configure the frontend

Create a local .env file using .env.example as a reference.

VITE_API_BASE_URL=http://localhost:8000

Install dependencies:

npm install

Step 3: Configure the backend

Navigate to the backend directory:

cd backend

Create a Python virtual environment:

python -m venv .venv

Activate it on Windows:

.venv\Scripts\Activate.ps1

Install backend dependencies:

python -m pip install -r requirements.txt

Step 4: Configure PostgreSQL

Set the database credentials through environment variables.

For Windows PowerShell:

$env:DB_USER = "postgres"
$env:DB_PASSWORD = "YOUR_DATABASE_PASSWORD"
$env:DB_HOST = "localhost"
$env:DB_PORT = "5432"
$env:DB_NAME = "ecco_procurement"

Alternatively, configure a DATABASE_URL environment variable.

Never commit database passwords or credentials to version control.

Step 5: Start the backend

From the backend directory:

python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload

Backend URL:

http://127.0.0.1:8000

Interactive API documentation:

http://127.0.0.1:8000/docs

Step 6: Start the frontend

Open another terminal at the project root:

npm run dev

Frontend URL:

http://localhost:5173

8. API Overview

The backend exposes REST endpoints covering the following areas:

Area

Example endpoints

Health

/api/v1/health

Procurement

/api/v1/procurement/overview

Pipeline management

/api/v1/pipelines

Pipeline execution

/api/v1/pipelines/{id}/execute

Pipeline runs

/api/v1/pipeline-runs

Data sources

/api/v1/sources

Data destinations

/api/v1/destinations

Data quality rules

/api/v1/data-quality/rules

Data quality validations

/api/v1/data-quality/validations

Audit logs

/api/v1/logs/audit

Commodities

/api/commodities

For the complete endpoint definitions and request schemas, refer to the interactive FastAPI documentation at /docs.

9. Build and Verification

Frontend production build

npm run build

Backend syntax verification

python -m compileall -q main.py database.py commodities_api.py procurement_analytics.py

Database connection verification

python -c "import database; print(database.check_database_connection())"

10. Data Scope and Limitations

Procurement analysis is based on historical data covering January 2020–December 2024.

Forecasting pages present historical model performance and evaluation metrics; they should not be interpreted as guaranteed future forecasts.

Recommendations are analytical decision-support outputs, not automatic purchase approvals.

Supplier and SKU fields unavailable in the underlying dataset may be displayed as unclassified or unavailable.

Pipeline metadata tables may initially be empty until pipelines and validation records are configured.

A successful backend connection does not imply that all historical procurement data has been loaded.

Live supplier inventory, order execution, and real-time purchasing functionality are not claimed by this project.

11. Security and Configuration

Environment files containing credentials are excluded through .gitignore.

.env.example contains frontend configuration guidance only.

Database credentials must be provided through local environment variables.

Local database files, Python caches, and backup files are excluded from version control.

12. Project Objective

The objective of ECCO Procurement Intelligence is to demonstrate how historical procurement data, forecasting evaluation, supplier analysis, and data engineering workflows can be brought together into a unified application.

The project combines frontend development, REST API integration, relational database management, procurement analytics, and data quality monitoring.

Project: ECCO Procurement Intelligence
Domain: Data Engineering / Procurement Analytics
Frontend: React + TypeScript
Backend: Python + FastAPI
Database: PostgreSQL
Repository: ecco-procurement-Copy