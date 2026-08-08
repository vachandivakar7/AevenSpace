"""HTTP routers, one module per resource.

Kept import-free so that ``from app.routers import auth, pages`` in main.py
does not pull every module in on any single import — a router that imports a
service that imports a router is a cycle waiting to happen.
"""
