"""Create the first administrator from the command line:  python -m app.create_admin [ID]"""
import getpass
import sys

from sqlalchemy import select

from app import auth
from app.auth_db import User, get_auth_engine


def main() -> None:
    get_auth_engine()
    login_id = auth.normalize_id(sys.argv[1] if len(sys.argv) > 1 else "ADM-0001")
    password = getpass.getpass(f"Password for {login_id}: ")
    if password != getpass.getpass("Repeat password: "):
        sys.exit("Passwords do not match.")
    problem = auth.password_problem(password, login_id)
    if problem:
        sys.exit(problem)
    with auth._factory()() as db:
        if db.scalar(select(User).where(User.login_id == login_id)):
            sys.exit("That ID already exists.")
        db.add(User(login_id=login_id, name="System Administrator", title=auth.ROLE_TITLE["admin"], role="admin",
                    pw_hash=auth._hasher.hash(password), must_change=False))
        auth.audit(db, login_id, "Account created", "Created from command line")
        db.commit()
    print(f"Administrator {login_id} created.")


if __name__ == "__main__":
    main()
