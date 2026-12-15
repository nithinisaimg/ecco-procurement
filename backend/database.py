
import os
import uuid
from datetime import datetime

from sqlalchemy import (
    create_engine,
    text,
    Column,
    String,
    Boolean,
    DateTime,
    Integer,
    BigInteger,
    Text,
    ForeignKey,
    JSON,
)
from sqlalchemy.engine import URL
from sqlalchemy.orm import declarative_base, sessionmaker, relationship


# ==========================================
# DATABASE CONFIGURATION
# ==========================================

try:
    from dotenv import load_dotenv
    load_dotenv()
    load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))
    load_dotenv(r"C:\ecco-procurement\.env")
except Exception:
    pass

# Fallback: parse .env files directly without third-party dependencies
for _env_candidate in [
    os.path.join(os.path.dirname(__file__), ".env"),
    os.path.join(os.path.dirname(os.path.dirname(__file__)), ".env"),
    r"C:\ecco-procurement\.env",
]:
    if os.path.exists(_env_candidate):
        try:
            with open(_env_candidate, "r", encoding="utf-8") as _f:
                for _line in _f:
                    _line = _line.strip()
                    if _line and not _line.startswith("#") and "=" in _line:
                        _k, _v = _line.split("=", 1)
                        os.environ.setdefault(_k.strip(), _v.strip().strip("'\""))
        except Exception:
            pass

DATABASE_URL = os.getenv("DATABASE_URL")

if not DATABASE_URL:
    DB_USER = os.getenv("DB_USER", "postgres")
    DB_PASSWORD = os.getenv("DB_PASSWORD")
    DB_HOST = os.getenv("DB_HOST", "localhost")
    DB_PORT = os.getenv("DB_PORT", "5432")
    DB_NAME = os.getenv("DB_NAME", "ecco_procurement")

    if not DB_PASSWORD:
        raise RuntimeError(
            "Database password is not configured. "
            "Set the DB_PASSWORD or DATABASE_URL environment variable."
        )

    DATABASE_URL = URL.create(
        drivername="postgresql+psycopg",
        username=DB_USER,
        password=DB_PASSWORD,
        host=DB_HOST,
        port=int(DB_PORT),
        database=DB_NAME,
    )


# ==========================================
# DATABASE ENGINE AND SESSION
# ==========================================

from core.config import get_settings as _get_ecco_settings

_ecco_cfg = _get_ecco_settings()

connect_args = (
    {"check_same_thread": False}
    if str(DATABASE_URL).startswith("sqlite")
    else {"options": f"-c statement_timeout={_ecco_cfg.db_statement_timeout_ms}"}
)

_engine_kwargs = {
    "connect_args": connect_args,
    "pool_pre_ping": True,
}
if not str(DATABASE_URL).startswith("sqlite"):
    _engine_kwargs.update(
        {
            "pool_size": _ecco_cfg.db_pool_size,
            "max_overflow": _ecco_cfg.db_max_overflow,
            "pool_timeout": _ecco_cfg.db_pool_timeout,
            "pool_recycle": _ecco_cfg.db_pool_recycle,
        }
    )

engine = create_engine(
    DATABASE_URL,
    **_engine_kwargs,
)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)

Base = declarative_base()


# ==========================================
# DATABASE SESSION
# ==========================================

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ==========================================
# DATABASE CONNECTION CHECK
# ==========================================

def check_database_connection():
    try:
        with engine.connect() as conn:

            if engine.dialect.name == "postgresql":
                db_name = conn.execute(
                    text("SELECT current_database();")
                ).scalar_one()
            else:
                db_name = "SQLite"

            return {
                "connected": True,
                "database": db_name,
                "dialect": engine.dialect.name,
                "pool_active": getattr(
                    engine.pool, "checkedout", lambda: 0
                )(),
                "pool_idle": getattr(
                    engine.pool, "checkedin", lambda: 0
                )(),
            }

    except Exception as e:
        return {
            "connected": False,
            "database": "unknown",
            "dialect": (
                engine.dialect.name
                if hasattr(engine, "dialect")
                else "unknown"
            ),
            "error": str(e),
            "pool_active": 0,
            "pool_idle": 0,
        }


# ==========================================
# UUID GENERATOR
# ==========================================

def generate_uuid():
    return str(uuid.uuid4())


# ==========================================
# DATA SOURCE MODEL
# ==========================================

class DataSourceModel(Base):
    __tablename__ = "data_sources"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    name = Column(String(100), unique=True, nullable=False)
    type = Column(String(50), nullable=False)
    connection_config = Column(JSON, nullable=False, default=dict)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(
        DateTime,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
        nullable=False,
    )


# ==========================================
# DATA DESTINATION MODEL
# ==========================================

class DataDestinationModel(Base):
    __tablename__ = "data_destinations"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    name = Column(String(100), unique=True, nullable=False)
    type = Column(String(50), nullable=False)
    connection_config = Column(JSON, nullable=False, default=dict)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(
        DateTime,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
        nullable=False,
    )


# ==========================================
# PIPELINE MODEL
# ==========================================

class PipelineModel(Base):
    __tablename__ = "pipelines"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    name = Column(String(120), unique=True, nullable=False)
    description = Column(Text, nullable=True)

    source_id = Column(
        String(36),
        ForeignKey("data_sources.id"),
        nullable=False,
    )

    destination_id = Column(
        String(36),
        ForeignKey("data_destinations.id"),
        nullable=False,
    )

    schedule_cron = Column(String(50), nullable=True)
    status = Column(String(20), default="ACTIVE", nullable=False)

    transformation_config = Column(
        JSON,
        default=lambda: {"steps": []},
        nullable=False,
    )

    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(
        DateTime,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
        nullable=False,
    )

    source = relationship("DataSourceModel")
    destination = relationship("DataDestinationModel")


# ==========================================
# PIPELINE RUN MODEL
# ==========================================

class PipelineRunModel(Base):
    __tablename__ = "pipeline_runs"

    id = Column(String(36), primary_key=True, default=generate_uuid)

    pipeline_id = Column(
        String(36),
        ForeignKey("pipelines.id"),
        nullable=False,
    )

    run_type = Column(String(30), default="MANUAL", nullable=False)
    status = Column(String(20), default="QUEUED", nullable=False)

    started_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    completed_at = Column(DateTime, nullable=True)

    records_extracted = Column(BigInteger, default=0, nullable=False)
    records_loaded = Column(BigInteger, default=0, nullable=False)
    records_errored = Column(BigInteger, default=0, nullable=False)

    error_summary = Column(Text, nullable=True)

    pipeline = relationship("PipelineModel")


# ==========================================
# DATA QUALITY RULE MODEL
# ==========================================

class DQRuleModel(Base):
    __tablename__ = "dq_rules"

    id = Column(String(36), primary_key=True, default=generate_uuid)

    pipeline_id = Column(
        String(36),
        ForeignKey("pipelines.id"),
        nullable=True,
    )

    target_table = Column(String(100), nullable=False)
    target_column = Column(String(100), nullable=True)
    rule_type = Column(String(40), nullable=False)

    parameters = Column(JSON, default=dict, nullable=False)
    severity = Column(String(20), default="CRITICAL", nullable=False)
    is_enabled = Column(Boolean, default=True, nullable=False)

    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


# ==========================================
# DATA QUALITY VALIDATION MODEL
# ==========================================

class DQValidationRunModel(Base):
    __tablename__ = "dq_validation_runs"

    id = Column(String(36), primary_key=True, default=generate_uuid)

    pipeline_run_id = Column(
        String(36),
        ForeignKey("pipeline_runs.id"),
        nullable=False,
    )

    rule_id = Column(
        String(36),
        ForeignKey("dq_rules.id"),
        nullable=False,
    )

    status = Column(String(20), nullable=False)

    records_checked = Column(BigInteger, default=0, nullable=False)
    records_failed = Column(BigInteger, default=0, nullable=False)
    execution_time_ms = Column(Integer, default=0, nullable=False)

    failure_sample = Column(JSON, default=list, nullable=True)
    executed_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    rule = relationship("DQRuleModel")


# ==========================================
# PIPELINE LOG MODEL
# ==========================================

class PipelineLogModel(Base):
    __tablename__ = "pipeline_logs"

    id = Column(String(36), primary_key=True, default=generate_uuid)

    pipeline_run_id = Column(
        String(36),
        ForeignKey("pipeline_runs.id"),
        nullable=False,
    )

    log_level = Column(String(10), nullable=False)
    stage = Column(String(30), nullable=False)
    message = Column(Text, nullable=False)

    timestamp = Column(DateTime, default=datetime.utcnow, nullable=False)


# ==========================================
# AUDIT LOG MODEL
# ==========================================

class AuditLogModel(Base):
    __tablename__ = "audit_logs"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    entity_type = Column(String(50), nullable=False)
    entity_id = Column(String(36), nullable=True)
    action = Column(String(50), nullable=False)
    status = Column(String(20), default="SUCCESS", nullable=False)
    details = Column(Text, nullable=True)

    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


# ==========================================
# DATABASE INITIALIZATION
# ==========================================

def init_db():
    Base.metadata.create_all(bind=engine)

    # Verify the database connection after initialization.
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
