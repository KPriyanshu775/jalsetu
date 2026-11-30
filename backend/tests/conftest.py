import os
import tempfile
from pathlib import Path

# Must run before the app is imported: use a throwaway auth database and a known bootstrap administrator.
_tmp = Path(tempfile.mkdtemp(prefix="jalsetu-auth-test-"))
os.environ["AUTH_DATABASE_URL"] = f"sqlite:///{_tmp / 'auth.db'}"
os.environ["AUTH_SECRET"] = "test-secret-not-for-production"
os.environ["BOOTSTRAP_ADMIN_ID"] = "ADM-0001"
os.environ["BOOTSTRAP_ADMIN_PASSWORD"] = "Boot#Admin2026"
os.environ["AUTH_LOCK_SECONDS"] = "300"
