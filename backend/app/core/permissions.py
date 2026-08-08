"""Authorisation rules.

One module decides who may do what, and the routers ask it. The alternative —
each endpoint re-deriving the rule — is how a single forgotten check turns into
one workspace reading another's documents.

Two conventions matter here:

* **Roles are ordered.** ``OWNER > ADMIN > MEMBER > GUEST``, so a check is
  "at least MEMBER" rather than a list of roles that someone forgets to extend
  when a role is added.
* **Absence and denial look identical.** Asking for a workspace you are not in
  returns 404, never 403. A 403 confirms the resource exists, which is enough
  to enumerate other tenants' page ids.
"""

from __future__ import annotations

from fastapi import HTTPException, status

from app.models import Role

#: Higher beats lower. Membership checks compare on this rather than on
#: equality, so adding a role between two existing ones does not require
#: revisiting every call site.
ROLE_RANK: dict[Role, int] = {
    Role.GUEST: 0,
    Role.MEMBER: 1,
    Role.ADMIN: 2,
    Role.OWNER: 3,
}


def has_role(actual: Role, minimum: Role) -> bool:
    """Does ``actual`` meet or exceed ``minimum``?"""
    return ROLE_RANK[actual] >= ROLE_RANK[minimum]


def not_found(what: str = "Resource") -> HTTPException:
    """The deliberate 404.

    Used both for genuinely missing rows and for rows the caller may not see,
    so the two are indistinguishable from outside.
    """
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{what} not found.")


def forbidden(message: str) -> HTTPException:
    """A real 403 — the caller is a member, but not a powerful enough one.

    Safe to return here precisely because membership is already established;
    nothing is leaked that the caller cannot already see.
    """
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=message)


def require_role(actual: Role, minimum: Role, action: str) -> None:
    """Raise unless ``actual`` is at least ``minimum``."""
    if not has_role(actual, minimum):
        raise forbidden(
            f"Your role ({actual.value}) is not allowed to {action}. "
            f"This requires {minimum.value} or higher."
        )


def can_edit_content(role: Role) -> bool:
    """Guests read; everyone else writes."""
    return has_role(role, Role.MEMBER)


def require_can_edit(role: Role, action: str = "edit content") -> None:
    require_role(role, Role.MEMBER, action)


def require_can_manage_members(role: Role) -> None:
    require_role(role, Role.ADMIN, "manage workspace members")


def require_owner(role: Role, action: str) -> None:
    require_role(role, Role.OWNER, action)


def can_assign_role(actor: Role, target_role: Role) -> bool:
    """May ``actor`` grant or revoke ``target_role``?

    An admin may manage members and guests but not other admins or owners —
    otherwise "admin" is really "owner", since an admin could promote itself
    or demote the person who invited it.
    """
    if actor is Role.OWNER:
        return True
    if actor is Role.ADMIN:
        return ROLE_RANK[target_role] < ROLE_RANK[Role.ADMIN]
    return False


def require_can_assign_role(actor: Role, target_role: Role) -> None:
    if not can_assign_role(actor, target_role):
        raise forbidden(
            f"A {actor.value} cannot grant or change the {target_role.value} role."
        )
