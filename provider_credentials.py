"""Use the current Windows user's Credential Manager for third-party API keys."""

import ctypes
from ctypes import wintypes


class Credential(ctypes.Structure):
    _fields_ = [
        ("flags", wintypes.DWORD), ("kind", wintypes.DWORD), ("target", wintypes.LPWSTR),
        ("comment", wintypes.LPWSTR), ("last_written", wintypes.FILETIME),
        ("size", wintypes.DWORD), ("blob", ctypes.POINTER(ctypes.c_ubyte)),
        ("persist", wintypes.DWORD), ("attribute_count", wintypes.DWORD),
        ("attributes", ctypes.c_void_p), ("alias", wintypes.LPWSTR), ("username", wintypes.LPWSTR),
    ]


def store():
    if not hasattr(ctypes, "WinDLL"):
        raise OSError("Windows Credential Manager unavailable.")
    api = ctypes.WinDLL("Advapi32", use_last_error=True)
    for name, args in {
        "CredReadW": [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.POINTER(ctypes.POINTER(Credential))],
        "CredWriteW": [ctypes.POINTER(Credential), wintypes.DWORD],
        "CredDeleteW": [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD],
    }.items():
        fn = getattr(api, name)
        fn.argtypes, fn.restype = args, wintypes.BOOL
    api.CredFree.argtypes, api.CredFree.restype = [ctypes.c_void_p], None
    return api


def target(identifier):
    return "MiLuoDramaStudio/OpenAPI/" + identifier


def read(identifier):
    api = store()
    entry = ctypes.POINTER(Credential)()
    if not api.CredReadW(target(identifier), 1, 0, ctypes.byref(entry)):
        if ctypes.get_last_error() == 1168:
            return ""
        raise OSError("Cannot read the saved API key.")
    try:
        return ctypes.string_at(entry.contents.blob, entry.contents.size).decode("utf-8")
    finally:
        api.CredFree(entry)


def write(identifier, token):
    raw = token.encode("utf-8")
    buffer = (ctypes.c_ubyte * len(raw)).from_buffer_copy(raw)
    entry = Credential(kind=1, target=target(identifier), size=len(raw), blob=buffer,
                       persist=2, username="MiLuoDramaStudio")
    if not store().CredWriteW(ctypes.byref(entry), 0):
        raise OSError("Cannot store the API key.")


def remove(identifier):
    if not store().CredDeleteW(target(identifier), 1, 0) and ctypes.get_last_error() != 1168:
        raise OSError("Cannot remove the previous API key.")
