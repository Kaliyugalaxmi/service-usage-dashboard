# Service Usage & Operations Dashboard

An intelligent service operations dashboard that transforms API usage data into actionable insights through performance analytics, error monitoring, latency tracking, usage trends, and cost analysis.

## Overview

This project provides a centralized dashboard to monitor and analyze API service performance over a 30-day period.

It helps operations teams identify high-traffic services, increasing error rates, slow response times, and operational costs.

## Project Context

This project was developed as part of a Full-Stack Engineer take-home assignment. The objective was to build a service operations dashboard that helps an operations lead analyze 30 days of usage data across eight services and make informed decisions through key performance metrics, service-level filtering, and operational insights.

## Features

- Monitor total API requests across services.
- Track error counts and weighted error rates.
- Analyze P95 response latency.
- Monitor operational costs.
- Filter records by individual service.
- Visualize daily usage and performance trends.
- Identify potential service degradation.
- Handle duplicate records and missing values.
- View interactive API documentation.

## Tech Stack

- Python
- FastAPI
- HTML
- CSS
- JavaScript
- JSON
- Pytest
- Vercel

## Project Structure

    service-usage-dashboard/
    ├── main.py
    ├── data_processor.py
    ├── service-usage.json
    ├── requirements.txt
    ├── static/
    │   ├── index.html
    │   ├── styles.css
    │   └── app.js
    └── tests/
        ├── test_api.py
        └── test_data_processor.py

## Getting Started

### 1. Clone the repository

    git clone https://github.com/Kaliyugalaxmi/service-usage-dashboard.git

### 2. Navigate to the project folder

    cd service-usage-dashboard

### 3. Create a virtual environment

    python -m venv .venv

### 4. Activate the virtual environment

Windows:

    .venv\Scripts\activate

### 5. Install dependencies

    pip install -r requirements.txt

### 6. Run the application

    uvicorn main:app --reload

Open the dashboard:

    http://127.0.0.1:8000

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | /api/health | Check API health |
| GET | /api/services | Retrieve available services |
| GET | /api/usage | Retrieve usage data and analytics |
| GET | /api/usage?service=search | Filter data by service |
| GET | /docs | Interactive Swagger documentation |

## Running Tests

Run the automated tests using:

    pytest -v

## Data Quality Handling

The application handles:

- Exact duplicate records.
- Missing P95 latency values.
- Negative cost entries.
- Inconsistent service-name casing.
- Out-of-order records.

Original data is preserved while potential data-quality issues are identified and handled transparently.

## Future Improvements

- Real-time service monitoring.
- Advanced date-range filtering.
- Detailed root-cause investigation.
- More comprehensive automated tests.

## Project Scope

This project analyzes a historical 30-day service usage dataset. It does not currently provide live production monitoring or automatic root-cause diagnosis.

## Author

**Kaliyugalaxmi Konar**

GitHub: https://github.com/Kaliyugalaxmi
