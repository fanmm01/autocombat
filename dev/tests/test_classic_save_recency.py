"""Save recency comes from storage metadata, without changing stored game state."""
from pathlib import Path
import tempfile
import unittest

from infrastructure.ui_store import Store


class ClassicSaveRecencyTests(unittest.TestCase):
    def test_list_exposes_metadata_order_without_persisting_it_into_documents(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Store(Path(tmp) / 'saves.sqlite3')
            store.put('classic_match', {'id': 'recent', 'account_id': 'a'}, updated_at=400)
            store.put('classic_match', {'id': 'old', 'account_id': 'a'}, updated_at=100)
            store.put('tournament', {'id': 't'}, updated_at=300)
            rows = store.list('classic_match', include_updated_at=True)
            self.assertEqual([(row['id'], row['updated_at']) for row in rows], [('recent', 400), ('old', 100)])
            self.assertEqual(store.list('tournament', include_updated_at=True)[0]['updated_at'], 300)
            self.assertNotIn('updated_at', store.get('classic_match', 'recent'))
            self.assertEqual([row['id'] for row in store.list('classic_match')], ['old', 'recent'])

    def test_legacy_document_without_metadata_remains_visible(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Store(Path(tmp) / 'saves.sqlite3')
            store.put('classic_match', {'id': 'legacy'})
            with store.connect() as db:
                db.execute('DELETE FROM record_meta WHERE kind=?', ('classic_match',))
            self.assertEqual(store.list('classic_match', include_updated_at=True), [{'id': 'legacy', 'updated_at': 0}])
