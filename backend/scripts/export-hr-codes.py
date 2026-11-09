"""
Export fleet_driver_id -> employee_id mapping from Django's SQLite DB.
Run: python scripts/export-hr-codes.py > scripts/hr-codes.json
"""
import sqlite3, json, sys

db_path = r'D:\PAYROLL\db.sqlite3'
conn = sqlite3.connect(db_path)
rows = conn.execute("""
    SELECT n.fleet_driver_id, e.employee_id
    FROM employees_fleetexternaldrivernotification n
    JOIN employees_employee e ON e.id = n.enrolled_employee_id
    WHERE n.status = 'enrolled'
      AND n.fleet_driver_id IS NOT NULL
      AND n.fleet_driver_id != ''
      AND e.employee_id IS NOT NULL
""").fetchall()
conn.close()

result = [{"fleet_driver_id": r[0], "employee_id": r[1]} for r in rows]
json.dump(result, sys.stdout, indent=2)
sys.stderr.write(f"\nExported {len(result)} records.\n")
