"""
FortiVoice phone-system REST client (read-only).

Based on the FortiVoice 7.0.7 REST API Reference Guide. The supported REST
surface is deliberately small — only three resources exist:

  POST /api/v1/VoiceadminLogin   {"name","password"}  -> sets APSCOOKIE cookie
  GET  /api/v1/DeviceSip_phone   ?reqAction=1&mdomain=system&startIndex&pageSize
  POST /api/v1/SysStatusLicinfo  {"reqAction":22}

There is NO REST resource for the extension directory, users, or ring groups,
so this client can only enumerate *provisioned SIP phones* and the extension /
owner-name each is associated with. That is enough to reconcile internal phone
numbers against the AD-sourced directory. Ring groups are managed manually.

Prerequisites on the appliance:
  * Global:    config system global / set rest-api enable / end
  * Per-admin: System > Administrator > Administrator > Access mode -> REST API
"""
from __future__ import annotations

import logging
from typing import Any

import requests

log = logging.getLogger("apex.fortivoice")

LOGIN_PATH = "/api/v1/VoiceadminLogin"
SIP_PHONE_PATH = "/api/v1/DeviceSip_phone"

_PAGE_SIZE = 100
_MAX_PAGES = 200  # hard stop (20k devices) so a bad nextPage flag can't loop forever


class FortiVoiceError(Exception):
    """Any FortiVoice API failure (network, auth, or bad response)."""


def _normalize_host(host: str) -> str:
    h = (host or "").strip().rstrip("/")
    if not h:
        raise FortiVoiceError("FortiVoice host is empty")
    if not (h.startswith("http://") or h.startswith("https://")):
        h = "https://" + h
    return h


class FortiVoiceClient:
    def __init__(self, host: str, user: str, password: str, *,
                 verify_ssl: bool = False, timeout: int = 15):
        self.base = _normalize_host(host)
        self.user = user
        self.password = password
        self.verify_ssl = verify_ssl
        self.timeout = timeout
        self._session: requests.Session | None = None

    # -- context manager -------------------------------------------------
    def __enter__(self) -> "FortiVoiceClient":
        self.login()
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def close(self) -> None:
        if self._session is not None:
            try:
                self._session.close()
            finally:
                self._session = None

    # -- auth ------------------------------------------------------------
    def login(self) -> None:
        sess = requests.Session()
        sess.verify = self.verify_ssl
        if not self.verify_ssl:
            # Appliance ships a self-signed cert; silence the per-request warning.
            try:
                from urllib3.exceptions import InsecureRequestWarning
                requests.packages.urllib3.disable_warnings(InsecureRequestWarning)  # type: ignore[attr-defined]
            except Exception:
                pass
        try:
            resp = sess.post(
                self.base + LOGIN_PATH,
                json={"name": self.user, "password": self.password},
                headers={"Content-Type": "application/json"},
                timeout=self.timeout,
            )
        except requests.RequestException as e:
            raise FortiVoiceError(f"Не удалось подключиться к FortiVoice: {e}") from e

        if resp.status_code != 200:
            raise FortiVoiceError(f"Ошибка входа FortiVoice (HTTP {resp.status_code})")

        # Success is signalled by the APSCOOKIE cookie (per the API guide). Some
        # builds also return a `token` field in the JSON body.
        has_cookie = any(c.name == "APSCOOKIE" for c in sess.cookies)
        body_ok = False
        try:
            body = resp.json()
            body_ok = bool(body.get("token")) or body.get("loginstatus") in (1, "1")
        except Exception:
            body = {}
        if not (has_cookie or body_ok):
            raise FortiVoiceError("FortiVoice принял запрос, но не выдал сессию (проверьте логин/пароль и режим REST API у администратора)")
        self._session = sess

    # -- resources -------------------------------------------------------
    def _get(self, path: str, params: dict[str, Any]) -> dict:
        if self._session is None:
            raise FortiVoiceError("Клиент FortiVoice не аутентифицирован")
        try:
            resp = self._session.get(self.base + path, params=params, timeout=self.timeout)
        except requests.RequestException as e:
            raise FortiVoiceError(f"Ошибка запроса FortiVoice: {e}") from e
        if resp.status_code == 403:
            raise FortiVoiceError("FortiVoice отклонил запрос (403): у администратора нет прав REST API на ресурс")
        if resp.status_code != 200:
            raise FortiVoiceError(f"FortiVoice вернул HTTP {resp.status_code}")
        try:
            return resp.json()
        except ValueError as e:
            raise FortiVoiceError("FortiVoice вернул не-JSON ответ") from e

    def iter_sip_phones(self) -> list[dict[str, Any]]:
        """Return every provisioned SIP phone, normalized. Handles pagination."""
        out: list[dict[str, Any]] = []
        start = 0
        for _ in range(_MAX_PAGES):
            data = self._get(SIP_PHONE_PATH, {
                "reqAction": 1,
                "mdomain": "system",
                "startIndex": start,
                "pageSize": _PAGE_SIZE,
                "extraParam": "",
            })
            collection = data.get("collection") or []
            for d in collection:
                out.append(self._normalize_device(d))
            total = data.get("totalRemoteCount")
            start += len(collection)
            if not collection:
                break
            if data.get("nextPage") is False and (total is None or start >= int(total)):
                break
            if total is not None and start >= int(total):
                break
        return out

    @staticmethod
    def _normalize_device(d: dict) -> dict[str, Any]:
        ext = str(d.get("associated_number") or "").strip()
        return {
            "mac": str(d.get("mkey") or "").strip(),
            "extension": ext,
            "display_name": str(d.get("associated_display_name") or "").strip(),
            "device_ip": str(d.get("device_ip") or "").strip(),
            "phone_type": str(d.get("phone_type") or "").strip(),
            "registered": str(d.get("registration_status") or "0") in ("1", 1, "true", "True"),
            "raw_unassigned": d.get("unassigned"),
        }


def test_connection(host: str, user: str, password: str, *, verify_ssl: bool = False,
                    timeout: int = 12) -> dict[str, Any]:
    """Used by the admin 'Test connection' button. Logs in and counts devices
    with a real extension. Never raises — returns {ok: bool, ...}."""
    if not host or not user or not password:
        return {"ok": False, "error": "Не заполнены адрес/пользователь/пароль"}
    try:
        with FortiVoiceClient(host, user, password, verify_ssl=verify_ssl, timeout=timeout) as c:
            phones = c.iter_sip_phones()
    except FortiVoiceError as e:
        return {"ok": False, "error": str(e)}
    except Exception as e:  # pragma: no cover - unexpected
        return {"ok": False, "error": f"Неожиданная ошибка: {e}"}
    with_ext = [p for p in phones if p["extension"]]
    sample = [{"extension": p["extension"], "name": p["display_name"]}
              for p in with_ext[:5]]
    return {
        "ok": True,
        "devices_total": len(phones),
        "with_extension": len(with_ext),
        "sample": sample,
    }
