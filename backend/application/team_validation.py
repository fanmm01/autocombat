"""Shared competitive-format roster validation."""


def validate_team(team, fmt, serials=None):
    size = {'1v1': 1, '2v2': 2, '3v3': 3, '4v4': 4}.get(fmt)
    if size is None or not isinstance(team, list) or len(team) != size:
        raise ValueError(f'{fmt} 每队必须恰有 {size or "有效数量的"} 名角色')
    if any(not isinstance(item, str) for item in team) or len(set(team)) != size:
        raise ValueError('队内角色必须有效且不重复')
    if serials is not None and any(item not in serials for item in team):
        raise ValueError('队伍包含已禁用或不存在的角色')
    return team


def valid_team(team, fmt, serials=None):
    try:
        validate_team(team, fmt, serials)
        return True
    except ValueError:
        return False
