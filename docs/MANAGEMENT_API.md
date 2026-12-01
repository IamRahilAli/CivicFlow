# Management API supplement
All endpoints are under `/api/v1`; protected routes require `Authorization: Bearer <accessToken>`. Office scope is derived from the authenticated account.

| Method | Route | Access |
|---|---|---|
| GET | /counters | Staff (assigned counter) or admin (office counters) |
| GET | /admin/management | Admin; office, departments/services, counters and staff |
| POST | /admin/management/:operation | Admin; supported operations below |
| GET | /admin/audit | Admin; office-scoped activity |

Operations: `department` (name), `counter` (name), `service` (departmentId, name, averageDurationMinutes, dailyTokenLimit), `service-update` (id, name, averageDurationMinutes, dailyTokenLimit, active), `staff` (name, email, password, counterId nullable), `assign` (id, counterId nullable). Refer to server/index.js for authoritative validation rules. No general delete or cross-office admin endpoint is provided. Staff queue actions use the current assigned counter. Admins select a counter from their office.
