"""Fill a local portal with realistic sample systems, users, access requests and audit history.

    python -m app.seed_showcase

For local demos only. Safe to re-run: existing systems, roles and users are left alone.
Sample users share the password in SHOWCASE_PASSWORD below (they don't have to change it).
"""

from datetime import timedelta

from sqlalchemy import func, select

from .config import settings
from .database import SessionLocal, create_schema
from .models import AccessRequest, Application, AuditLog, Permission, Role, User
from .security import hash_password, utcnow

SHOWCASE_PASSWORD = "Demo@12345"
D = settings.allowed_email_domain or "pahtama.com"  # sample addresses' domain

SYSTEMS = [
    ("Demand Planning", "demand-planning", "Forecasts, S&OP cycles and replenishment plans.",
     {"planner": "Builds and edits forecasts", "viewer": "Read-only access to plans", "approver": "Signs off the monthly plan"},
     {"forecast.view": ["planner", "viewer", "approver"], "forecast.edit": ["planner"], "plan.approve": ["approver"]}),
    ("Power BI", "power-bi", "Company dashboards and self-service reports.",
     {"viewer": "Views published reports", "author": "Publishes reports to workspaces", "admin": "Manages workspaces"},
     {"reports.view": ["viewer", "author", "admin"], "reports.publish": ["author", "admin"], "workspace.manage": ["admin"]}),
    ("Warehouse System", "warehouse", "Inbound, picking, stock counts and dispatch.",
     {"operator": "Scans and moves stock", "supervisor": "Approves adjustments and counts", "viewer": "Read-only stock view"},
     {"stock.view": ["operator", "supervisor", "viewer"], "stock.move": ["operator", "supervisor"], "stock.adjust": ["supervisor"]}),
    ("Sales Force Automation", "sales-force", "Outlets, visits, orders and route plans for field sales.",
     {"sales-rep": "Takes orders on route", "manager": "Manages routes and targets", "viewer": "Read-only sales data"},
     {"orders.create": ["sales-rep", "manager"], "routes.manage": ["manager"], "sales.view": ["sales-rep", "manager", "viewer"]}),
    ("Delivery Management", "delivery", "Trips, proof of delivery and fleet tracking.",
     {"dispatcher": "Plans trips and assigns drivers", "driver": "Confirms deliveries", "viewer": "Tracks trips"},
     {"trips.plan": ["dispatcher"], "pod.confirm": ["driver"], "trips.view": ["dispatcher", "driver", "viewer"]}),
    ("HR Self Service", "hr", "Leave, payslips and employee records.",
     {"employee": "Own leave and payslips", "manager": "Approves team leave", "hr-admin": "Manages employee records"},
     {"leave.request": ["employee", "manager"], "leave.approve": ["manager", "hr-admin"], "records.manage": ["hr-admin"]}),
]

# username, full name, admin?, active?, {client_id: [roles]}, last sign-in hours ago (None = never)
USERS = [
    ("zun.pwint", "Zun Pwint", False, True,
     {"demand-planning": ["planner"], "power-bi": ["viewer"], "warehouse": ["supervisor"], "sales-force": ["viewer"], "delivery": ["viewer"]}, 0.2),
    ("aung.khant", "Aung Khant", True, True,
     {"power-bi": ["admin"], "warehouse": ["viewer"], "delivery": ["dispatcher"], "hr": ["employee"]}, 1.5),
    ("thae.zar", "Thae Zar", False, True, {"warehouse": ["operator"], "delivery": ["driver"], "hr": ["employee"]}, 20),
    ("mya.thida", "Mya Thida", False, True, {"hr": ["hr-admin", "employee"], "power-bi": ["viewer"]}, 3),
    ("kyaw.zin", "Kyaw Zin", False, True, {"sales-force": ["manager"], "power-bi": ["author"], "hr": ["manager"]}, 5),
    ("su.myat", "Su Myat Noe", False, True, {"sales-force": ["sales-rep"], "hr": ["employee"]}, 26),
    ("htet.aung", "Htet Aung", False, True, {"demand-planning": ["approver"], "power-bi": ["viewer"]}, 50),
    ("ei.phyu", "Ei Phyu Sin", False, True, {"delivery": ["dispatcher"], "warehouse": ["viewer"]}, 8),
    ("min.thu", "Min Thu", False, False, {"sales-force": ["sales-rep"]}, 400),
    ("nandar.hlaing", "Nandar Hlaing", False, True, {"demand-planning": ["viewer"], "sales-force": ["viewer"]}, None),
    ("new.user", "New User", False, True, {}, None),
]

REQUESTS = [("hnin.wai@" + D, "power-bi", 0.5), ("thura.aung@" + D, "warehouse", 2), ("new.user@" + D, "sales-force", 4)]


def main() -> None:
    create_schema()
    now = utcnow()
    with SessionLocal() as db:
        admin = db.scalar(select(User).where(User.username == settings.admin_username))
        if admin is None:
            admin = User(username=settings.admin_username, email=settings.admin_email.lower(),
                         password_hash=hash_password(settings.admin_password or SHOWCASE_PASSWORD), is_admin=True)
            db.add(admin)
        if not admin.full_name:
            admin.full_name = "Portal Admin"

        apps: dict[str, Application] = {}
        for name, client_id, description, roles, perms in SYSTEMS:
            app = db.scalar(select(Application).where(Application.client_id == client_id))
            if app is None:
                app = Application(name=name, client_id=client_id, description=description, home_url="",
                                  redirect_uris=[f"http://localhost:9000/{client_id}/callback"],
                                  allow_access_requests=True)
                db.add(app)
                role_objs = {r: Role(name=r, description=d) for r, d in roles.items()}
                app.roles.extend(role_objs.values())
                for p, granted in perms.items():
                    perm = Permission(name=p, description="")
                    app.permissions.append(perm)
                    for r in granted:
                        role_objs[r].permissions.append(perm)
            apps[client_id] = app
        db.flush()

        # The tiles around the sign-in card, until an admin chooses their own (Applications > Sign-in page).
        if db.scalar(select(func.count(Application.id)).where(Application.sign_in_tile.is_not(None))) == 0:
            for place, app in enumerate(apps.values(), start=1):
                app.sign_in_tile = place

        if not admin.roles:  # so the admin's own launchpad isn't empty
            admin_access = {"demand-planning": "planner", "power-bi": "viewer", "warehouse": "supervisor",
                            "sales-force": "viewer", "delivery": "viewer"}
            admin.roles.extend(r for cid, name in admin_access.items() for r in apps[cid].roles if r.name == name)

        for username, full_name, is_admin, active, access, hours in USERS:
            user = db.scalar(select(User).where(func.lower(User.username) == username))
            if user is not None:
                continue
            user = User(username=username, full_name=full_name, email=f"{username}@{D}",
                        password_hash=hash_password(SHOWCASE_PASSWORD), is_admin=is_admin, is_active=active,
                        created_at=now - timedelta(days=60),
                        last_login_at=None if hours is None else now - timedelta(hours=hours))
            for client_id, role_names in access.items():
                user.roles.extend(r for r in apps[client_id].roles if r.name in role_names)
            db.add(user)

        for email, client_id, hours in REQUESTS:
            exists = db.scalar(select(AccessRequest).where(AccessRequest.email == email,
                                                           AccessRequest.application_id == apps[client_id].id))
            if exists is None:
                db.add(AccessRequest(email=email, application_id=apps[client_id].id,
                                     created_at=now - timedelta(hours=hours)))

        if db.scalar(select(func.count(AuditLog.id)).where(AuditLog.actor_username == "zun.pwint")) == 0:
            events = [
                (0.2, "zun.pwint", "login", "zun.pwint", ""),
                (0.25, admin.username, "user.roles", "zun.pwint", "Warehouse System: +supervisor"),
                (0.4, "zun.pwint", "sso.authorize", "Demand Planning", ""),
                (0.5, None, "access.request", "Power BI", "hnin.wai@" + D),
                (1.5, "aung.khant", "login", "aung.khant", ""),
                (1.6, "aung.khant", "sso.authorize", "Power BI", ""),
                (2.2, None, "login.failed", "min.thu", "Account disabled"),
                (3.0, admin.username, "user.update", "min.thu", "Disabled"),
                (5.0, "kyaw.zin", "sso.authorize", "Sales Force Automation", ""),
                (8.0, "ei.phyu", "sso.denied", "Demand Planning", "No role in this system"),
            ]
            for hours, actor, action, target, detail in events:
                db.add(AuditLog(created_at=now - timedelta(hours=hours), actor_username=actor,
                                action=action, target=target, detail=detail, ip="127.0.0.1"))
        db.commit()
    print(f"Showcase data ready. Sample users sign in with password {SHOWCASE_PASSWORD}.")


if __name__ == "__main__":
    main()
