"""Per-call references to existing state; no copied engines or persistent contexts."""

from characters.character_rule_context import bind_rule
from application import battle_application, battle_lifecycle, battle_reactions


def command_payload(*args, **kwargs):
    if args:
        return args[0] if len(args) == 1 else list(args)
    return kwargs


class BattleRuntime:
    def __init__(self, namespace):
        self.namespace = namespace

    def invoke(self, name, battle_id=None, data=None):
        modules = {
            'create_battle': battle_lifecycle,
            'prepare_ready': battle_lifecycle,
            'submit_action': battle_application,
            'submit_reaction': battle_reactions,
        }
        namespace = dict(self.namespace)
        namespace['_command_payload'] = command_payload
        namespace['jsonify'] = command_payload
        for key in list(namespace):
            if key.startswith('_command_') and hasattr(namespace[key], '__code__'):
                namespace[key] = bind_rule(namespace[key], namespace)
        workflow = bind_rule(getattr(modules[name], name), namespace)

        def execute():
            if name == 'create_battle':
                return workflow(data)
            if name == 'prepare_ready':
                return workflow(battle_id)
            return workflow(battle_id, data)

        if name != 'create_battle':
            with namespace['_lock']:
                engine = namespace['_battles'].get(battle_id)
                if engine and getattr(engine, '_sealdice_settlement', None):
                    return dict(
                        error=True,
                        code='card_sync_pending',
                        message='战后人物卡同步中，请使用 .btaend 重试完成同步',
                    ), 409
                result = execute()
        else:
            result = execute()
        return result if isinstance(result, tuple) else (result, 200)
