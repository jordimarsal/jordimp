from pathlib import Path

import yaml

COMPOSE_PATH = Path(__file__).resolve().parents[1] / "deploy" / "docker-compose.yml"
IDLE_SLEEP_FLAG = "--sleep-idle-seconds 600"


def test_model_services_pass_idle_sleep_flag() -> None:
    compose = yaml.safe_load(COMPOSE_PATH.read_text(encoding="utf-8"))
    services = compose["services"]

    assert IDLE_SLEEP_FLAG in services["ask-embed"]["command"]
    assert IDLE_SLEEP_FLAG in services["ask-gen"]["command"]
