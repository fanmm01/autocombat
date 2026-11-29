"""Explicit inputs and shared outcome of the battle command handlers."""

from dataclasses import dataclass, field
from typing import Any


@dataclass
class CommandContext:
    engine: Any
    data: dict
    action: str
    args: str
    target: str
    effective_uid: str
    entry_uid: str
    battle_id: str
    count: int
    restim_mode: int
    active_entry: dict
    il: list
    my_acts: dict
    batch_summons: list
    output: Any = ''
    needs_reaction: bool = False
    pending_attack: Any = None
    pending_attacks_list: list = field(default_factory=list)
    turn_advanced: bool = False
