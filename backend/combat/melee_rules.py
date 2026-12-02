"""Multi-team melee (3-team / 5-team FFA) geometry, metadata, and settlement rules.

Kept strictly opt-in and dependency-light so 2-team battles remain completely untouched,
and scripts/build/merge_backend.py can inline it ahead of battle_engine.py.
"""
from collections import deque
import math

from combat.grid_nav import format_coord, parse_coord, terrain_type

MELEE_ALLOWED_TEAM_COUNTS = (3, 5)
MELEE_MAX_TEAM_SIZE = {3: 4, 5: 3}
MELEE_DEFAULT_MAP_SIZE = {3: '12x12', 5: '14x14'}
MELEE_OVERTIME_START_ROUND = {3: 14, 5: 16}
MELEE_MAX_ROUNDS = {3: 30, 5: 35}
MELEE_PLACEMENT_COINS = {
    3: {1: 60, 2: 35, 3: 20},
    5: {1: 80, 2: 55, 3: 40, 4: 25, 5: 15},
}

MELEE_TEAM_PRESETS = (
    {
        'id': 'Y',
        'name': '星辉小队',
        'short': '星辉',
        'color': '#5ce1d0',
        'bar_color': '#48d68d',
        'zone_fill': 'rgba(92, 225, 208, 0.16)',
        'zone_stroke': '#5ce1d0',
    },
    {
        'id': 'X',
        'name': '晨曦小队',
        'short': '晨曦',
        'color': '#f16c8d',
        'bar_color': '#f16c8d',
        'zone_fill': 'rgba(241, 108, 141, 0.16)',
        'zone_stroke': '#f16c8d',
    },
    {
        'id': 'Z',
        'name': '翠影小队',
        'short': '翠影',
        'color': '#6ee787',
        'bar_color': '#52c97a',
        'zone_fill': 'rgba(110, 231, 135, 0.16)',
        'zone_stroke': '#6ee787',
    },
    {
        'id': 'W',
        'name': '绯月小队',
        'short': '绯月',
        'color': '#f5a642',
        'bar_color': '#f5a642',
        'zone_fill': 'rgba(245, 166, 66, 0.16)',
        'zone_stroke': '#f5a642',
    },
    {
        'id': 'V',
        'name': '紫微小队',
        'short': '紫微',
        'color': '#b08eff',
        'bar_color': '#a280ff',
        'zone_fill': 'rgba(176, 142, 255, 0.16)',
        'zone_stroke': '#b08eff',
    },
)

MELEE_TEAM_PRESET_BY_ID = {item['id']: item for item in MELEE_TEAM_PRESETS}


def melee_team_ids(team_count):
    """Return canonical ordered team IDs for a 3-team or 5-team melee."""
    count = int(team_count)
    return tuple(item['id'] for item in MELEE_TEAM_PRESETS[:count])


def melee_team_meta(team_id, index=0):
    """Return a copy of visual/name metadata for team_id."""
    base = MELEE_TEAM_PRESET_BY_ID.get(team_id)
    if base:
        return dict(base)
    fallback = MELEE_TEAM_PRESETS[index % len(MELEE_TEAM_PRESETS)]
    return dict(fallback, id=team_id, name=f'{team_id}队', short=f'{team_id}队')


def melee_placement_coins(team_count, rank):
    """Return coin reward for the given 1-based placement rank."""
    table = MELEE_PLACEMENT_COINS.get(int(team_count), MELEE_PLACEMENT_COINS[3])
    return int(table.get(int(rank), min(table.values())))


def _is_valid_spawn_cell(col, row, width, height, map_data, occupied):
    if not (0 <= col < width and 0 <= row < height):
        return False
    coord = format_coord(col, row)
    if not coord or coord in occupied:
        return False
    if map_data and terrain_type(map_data, coord) == 'wall':
        return False
    return True


def _nearest_free_spawn(anchor_col, anchor_row, width, height, map_data, occupied):
    start_c = max(0, min(width - 1, int(anchor_col)))
    start_r = max(0, min(height - 1, int(anchor_row)))
    if _is_valid_spawn_cell(start_c, start_r, width, height, map_data, occupied):
        return format_coord(start_c, start_r)
    q = deque([(start_c, start_r)])
    seen = {(start_c, start_r)}
    dirs = [(0, -1), (1, 0), (0, 1), (-1, 0), (1, -1), (1, 1), (-1, 1), (-1, -1)]
    while q:
        c, r = q.popleft()
        for dc, dr in dirs:
            nc, nr = c + dc, r + dr
            if (nc, nr) in seen or not (0 <= nc < width and 0 <= nr < height):
                continue
            seen.add((nc, nr))
            if _is_valid_spawn_cell(nc, nr, width, height, map_data, occupied):
                return format_coord(nc, nr)
            q.append((nc, nr))
    return format_coord(start_c, start_r)


def compute_melee_spawns(width, height, team_specs, map_data=None):
    """Assign radially symmetric spawn coordinates for N >= 3 teams.

    team_specs: list of (team_id, member_count) in canonical order.
    Returns dict {team_id: [coord_0, coord_1, ...]}.
    """
    n = len(team_specs)
    cx = (width - 1) / 2.0
    cy = (height - 1) / 2.0
    radius = max(2.2, min(width, height) / 2.0 - 1.8)
    occupied = set((map_data or {}).get('occupants') or {})
    result = {}

    for idx, (team_id, count) in enumerate(team_specs):
        angle = -math.pi / 2.0 + (2.0 * math.pi * idx) / max(1, n)
        ax = cx + radius * math.cos(angle)
        ay = cy + radius * math.sin(angle)
        # Tangent vector perpendicular to the radial direction keeps squads compact
        tx = -math.sin(angle)
        ty = math.cos(angle)
        # Inward vector toward center for second-row fallback
        ix = -math.cos(angle)
        iy = -math.sin(angle)

        coords = []
        for m in range(count):
            offset = m - (count - 1) / 2.0
            cand_c = int(round(ax + tx * offset))
            cand_r = int(round(ay + ty * offset))
            if not _is_valid_spawn_cell(cand_c, cand_r, width, height, map_data, occupied):
                # Try stepping slightly inward before falling back to BFS
                alt_c = int(round(ax + tx * offset * 0.5 + ix))
                alt_r = int(round(ay + ty * offset * 0.5 + iy))
                if _is_valid_spawn_cell(alt_c, alt_r, width, height, map_data, occupied):
                    coord = format_coord(alt_c, alt_r)
                else:
                    coord = _nearest_free_spawn(cand_c, cand_r, width, height, map_data, occupied)
            else:
                coord = format_coord(cand_c, cand_r)
            occupied.add(coord)
            coords.append(coord)
        result[team_id] = coords
    return result


def build_melee_placements(team_order, surviving_teams, eliminated_records, team_ratios=None):
    """Build ordered 1..N placement dicts from surviving teams and elimination history."""
    ratios = team_ratios or {}
    elim_by_team = {rec['team']: rec for rec in eliminated_records}
    ordered = []
    for team in surviving_teams:
        ordered.append({
            'team': team,
            'status': 'alive',
            'eliminated_round': None,
            'ratio': round(float(ratios.get(team, 0.0)), 4),
        })
    # Later elimination = higher placement rank
    for rec in reversed(eliminated_records):
        team = rec['team']
        if any(item['team'] == team for item in ordered):
            continue
        ordered.append({
            'team': team,
            'status': 'eliminated',
            'eliminated_round': rec.get('round'),
            'ratio': round(float(ratios.get(team, 0.0)), 4),
        })
    for team in team_order:
        if not any(item['team'] == team for item in ordered):
            rec = elim_by_team.get(team) or {}
            ordered.append({
                'team': team,
                'status': 'eliminated',
                'eliminated_round': rec.get('round'),
                'ratio': round(float(ratios.get(team, 0.0)), 4),
            })
    for idx, item in enumerate(ordered, start=1):
        item['rank'] = idx
    return ordered


def melee_mutual_sort_key(team, overflow_map, max_hp_map, rng_tiebreak):
    """Sort key where smaller tuple = better placement (less overflow damage)."""
    ov = overflow_map.get(team, float('inf'))
    mhp = max(1, max_hp_map.get(team, 1) or 1)
    pct = ov / mhp if math.isfinite(ov) else float('inf')
    return (ov, pct, rng_tiebreak[team])
