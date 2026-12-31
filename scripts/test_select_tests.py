#!/usr/bin/env python3
"""Check of scripts/select-tests.py: each rule of the picker must still pick.

    python3 scripts/test_select_tests.py

The picker reads a repository made of a dictionary here, so the check needs no
stack and no checkout of its own. Standard library only: it runs on the host,
where `make lint` lives.
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SPEC = importlib.util.spec_from_file_location(
    'select_tests', Path(__file__).with_name('select-tests.py')
)
assert SPEC and SPEC.loader
picker = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = picker
SPEC.loader.exec_module(picker)

BACKEND = 'backend/'
ALPHA = 'backend/app/modules/alpha/'
BETA = 'backend/app/modules/beta/'
GAMMA = 'backend/app/modules/gamma/'
TESTS = 'backend/tests/unit/'

FILES = {
    'backend/conftest.py': 'from tests._shared import build\n',
    'backend/tests/__init__.py': '',
    'backend/tests/_shared.py': 'from app.modules.gamma.models import Row\n',
    'backend/tests/_helper.py': 'VALUE = 1\n',
    'backend/tests/_wrapper.py': 'from ._helper import VALUE\n',
    TESTS + 'test_uses_the_wrapper.py': 'from tests._wrapper import VALUE\n',
    TESTS + 'test_patches_the_helper.py': "TARGET = 'tests._helper.VALUE'\n",
    'backend/app/__init__.py': '',
    'backend/app/core/engine.py': 'from app.modules.alpha.service import run\n',
    'backend/app/modules/__init__.py': '',
    ALPHA + '__init__.py': '',
    ALPHA + 'manifest.json': '{"name": "alpha"}',
    ALPHA + 'service.py': 'def run():\n    return 1\n',
    ALPHA + 'tests/test_alpha_own.py': 'def test_own():\n    pass\n',
    BETA + '__init__.py': '',
    BETA + 'manifest.json': '{"name": "beta", "requires": ["alpha", "items"]}',
    BETA + 'tests/test_beta_own.py': 'def test_own():\n    pass\n',
    GAMMA + '__init__.py': '',
    GAMMA + 'models.py': 'class Row:\n    pass\n',
    GAMMA + 'manifest.json': '{"name": "gamma", "optional_requires": ["beta"]}',
    GAMMA + 'tests/test_gamma_own.py': 'def test_own():\n    pass\n',
    TESTS + 'test_imports_service.py': 'from app.modules.alpha import service\n',
    TESTS + 'test_through_a_helper.py': 'from app.modules.alpha.tool import x\n',
    ALPHA + 'tool.py': 'from app.modules.alpha.service import run\nx = run\n',
    TESTS + 'test_patches_by_name.py': ("TARGET = 'app.modules.alpha.service.run'\n"),
    TESTS + 'test_calls_the_route.py': "URL = '/api/v1/alpha/things'\n",
    TESTS + 'test_uses_the_helper.py': 'from tests._helper import VALUE\n',
    TESTS + 'test_through_the_core.py': 'from app.core import engine\n',
    TESTS + 'test_walks_the_sources.py': "files = root.rglob('*.py')\n",
    TESTS + 'test_walks_the_frontend.py': "files = (root / 'frontend').rglob('*')\n",
    TESTS + 'test_loads_a_generator.py': 'spec_from_file_location(name, path)\n',
    TESTS + 'test_reads_the_guide.py': "text = read('docs/GUIDE.md')\n",
    TESTS + 'test_runs_the_script.py': "path = 'scripts/check_thing.py'\n",
    'backend/scripts/check_thing.py': 'print()\n',
    'backend/scripts/orphan.py': 'print()\n',
    TESTS + 'test_unrelated.py': 'def test_unrelated():\n    pass\n',
    'docs/GUIDE.md': '',
    'docs/OTHER.md': '',
    'frontend/src/lib/format.ts': 'export const f = 1;\n',
    'frontend/src/lib/format.test.ts': "import { f } from './format';\n",
    'frontend/src/lib/guard.test.ts': "readFileSync('x');\n",
    'frontend/src/lib/manifest.test.ts': "load('alpha/manifest.json');\n",
    'frontend/tests/e2e/login.spec.ts': '',
}

SRC = 'frontend/src/'
ALPHA_EN = SRC + 'modules/alpha/i18n/en.json'
BETA_EN = SRC + 'modules/beta/i18n/en.json'
THINGS_EN = SRC + 'i18n/locales/en/things.json'
FILES |= {
    ALPHA_EN: '{}',
    BETA_EN: '{}',
    THINGS_EN: '{}',
    SRC + 'modules/alpha/Panel.tsx': '',
    SRC + 'modules/alpha/Panel.test.tsx': '',
    SRC + 'modules/beta/parity.test.ts': 'import en from "./i18n/en.json";\n',
    SRC + 'modules/gamma/imports.test.ts': (
        'import a from "@/modules/alpha/i18n/en.json";\n'
    ),
    SRC + 'modules/gamma/globs.test.ts': (
        'import.meta.glob("../*/i18n/*.json");\n'
    ),
    SRC + 'modules/gamma/root-glob.test.ts': (
        'import.meta.glob("/src/i18n/locales/*/things.json");\n'
    ),
    SRC + 'modules/gamma/key.test.ts': "t('things:title');\n",
    SRC + 'modules/gamma/bound.test.ts': 'tFor("things");\n',
    SRC + 'modules/gamma/other.test.ts': "t('nothings:title'); t('things.a');\n",
    SRC + 'i18n/__tests__/parity.test.ts': '',
    SRC + 'test/i18n-plurals.test.tsx': '',
    SRC + 'App.catalogs.test.tsx': '',
}
CATALOG_CHECKS = {
    SRC + 'i18n/__tests__/parity.test.ts',
    SRC + 'test/i18n-plurals.test.tsx',
    SRC + 'App.catalogs.test.tsx',
}
DISK_READERS = {SRC + 'lib/guard.test.ts'}


class Memory(picker.Tree):
    def __init__(self, files):
        self.files = files

    def paths(self):
        return sorted(self.files)

    def read(self, path):
        return self.files.get(path, '')


def tree_of(without=(), **files):
    tree = {path: text for path, text in FILES.items() if path not in without}
    return Memory({**tree, **files})


def plan(*changed, without=(), **files):
    return picker.select(list(changed), tree_of(without, **files))


def round_plan(*changed, without=(), **files):
    return picker.select(list(changed), tree_of(without, **files), quick_round=True)


def printed(got):
    return '\n'.join(picker.render(got, Memory(FILES)))


def names(picked):
    return {Path(path).name for path in picked}


class AModuleChange(unittest.TestCase):
    def setUp(self):
        self.plan = plan(ALPHA + 'service.py')
        self.picked = names(self.plan.backend)

    def test_runs_the_modules_own_tests(self):
        self.assertIn('test_alpha_own.py', self.picked)

    def test_runs_the_tests_that_import_it(self):
        self.assertIn('test_imports_service.py', self.picked)

    def test_runs_the_tests_that_import_it_through_another_file(self):
        self.assertIn('test_through_a_helper.py', self.picked)

    def test_runs_the_tests_that_name_it(self):
        self.assertIn('test_patches_by_name.py', self.picked)
        self.assertIn('test_calls_the_route.py', self.picked)

    def test_runs_the_tests_of_the_modules_that_require_it(self):
        self.assertIn('test_beta_own.py', self.picked)
        self.assertIn('test_gamma_own.py', self.picked)

    def test_does_not_walk_past_the_core(self):
        self.assertNotIn('test_through_the_core.py', self.picked)

    def test_leaves_an_unrelated_test_out(self):
        self.assertFalse(self.plan.backend_full)
        self.assertNotIn('test_unrelated.py', self.picked)

    def test_runs_the_tests_that_read_the_repository(self):
        self.assertIn('test_walks_the_sources.py', self.picked)

    def test_runs_the_tests_that_load_a_script(self):
        self.assertIn('test_loads_a_generator.py', self.picked)

    def test_says_why(self):
        self.assertEqual(
            self.plan.backend[ALPHA + 'tests/test_alpha_own.py'],
            'tests of the changed module alpha',
        )

    def test_of_its_manifest_runs_the_frontend_test_that_names_it(self):
        picked = names(plan(ALPHA + 'manifest.json').frontend)
        self.assertIn('manifest.test.ts', picked)


class TheWholeBackend(unittest.TestCase):
    def whole(self, *changed, why, **kwargs):
        got = plan(*changed, **kwargs)
        self.assertTrue(got.backend_full, changed)
        self.assertIn(why, ' '.join(got.backend_full))
        self.assertEqual(got.backend, {})

    def test_the_core(self):
        self.whole('backend/app/core/engine.py', why='the core')

    def test_a_core_model_that_no_longer_exists(self):
        self.whole('backend/app/models/gone.py', why='the core')

    def test_a_migration(self):
        self.whole(ALPHA + 'migrations/versions/a.py', why='a migration')

    def test_a_conftest(self):
        self.whole(ALPHA + 'tests/conftest.py', why='fixtures')

    def test_what_a_shared_conftest_imports(self):
        self.whole('backend/tests/_shared.py', why='conftest imports it')
        self.whole(GAMMA + 'models.py', why='conftest imports it')

    def test_a_shared_fixture(self):
        self.whole('backend/tests/fixtures/rows.sql', why='shared fixture')

    def test_the_configuration(self):
        for path in picker.BACKEND_CONFIG:
            self.whole(path, why=picker.BACKEND_CONFIG[path])

    def test_a_deleted_test_helper(self):
        self.whole(
            'backend/tests/_helper.py',
            why='deleted test helper',
            without=['backend/tests/_helper.py'],
        )

    def test_a_file_that_does_not_parse(self):
        self.whole(
            ALPHA + 'service.py',
            why='does not parse',
            **{ALPHA + 'service.py': 'def (:\n'},
        )

    def test_a_backend_file_no_test_names(self):
        self.whole('backend/scripts/orphan.py', why='no test imports or names it')

    def test_the_makefile_and_compose_files_are_both_suites(self):
        for path in ('Makefile', 'docker-compose.yml', 'docker-compose.prod.yml'):
            got = plan(path)
            self.assertTrue(got.backend_full and got.frontend_full, path)


SERVICES = 'backend/app/services/items/'
CORE = {
    SERVICES + '__init__.py': 'from app.services.items._stock import total\n',
    SERVICES + '_stock.py': 'def total():\n    pass\n',
    SERVICES + '_retention.py': 'from ._stock import total\n',
    'backend/app/services/report.py': 'from app.services.items import _stock\n',
    'backend/app/models/item.py': 'class Item:\n    pass\n',
    TESTS + 'test_stock.py': 'from app.services.items._stock import total\n',
    TESTS + 'test_retention.py': 'from app.services.items import _retention\n',
    TESTS + 'test_report.py': 'from app.services import report\n',
    TESTS + 'test_the_package.py': 'from app.services.items import total\n',
    TESTS + 'test_upgrades.py': 'from alembic import command\n',
}


class ARound(unittest.TestCase):
    """`--round`: a bounded set where the rules ask for the whole suite."""

    def narrowed(self, *changed, why, **kwargs):
        got = round_plan(*changed, **kwargs)
        self.assertEqual((got.backend_full, got.frontend_full), ([], []), changed)
        self.assertIn(why, ' '.join(got.backend_narrowed))
        # Every narrowed set holds the tests that read the repository.
        self.assertIn('test_walks_the_sources.py', names(got.backend))
        self.assertNotIn('test_unrelated.py', names(got.backend))
        text = printed(got)
        self.assertNotIn('the whole suite', text)
        self.assertIn('backend: narrowed to', text)
        self.assertIn('every test still runs before the merge', text)
        self.assertIn(why, text)
        return names(got.backend)

    def test_of_a_core_change_runs_what_imports_it_through_its_package(self):
        picked = self.narrowed(SERVICES + '_stock.py', why='the core', **CORE)
        self.assertIn('test_stock.py', picked)
        self.assertIn('test_retention.py', picked)
        self.assertNotIn('test_report.py', picked)
        self.assertNotIn('test_the_package.py', picked)
        self.assertNotIn('test_upgrades.py', picked)

    def test_of_a_core_change_keeps_the_changed_tests_and_modules(self):
        picked = self.narrowed(
            SERVICES + '_stock.py',
            ALPHA + 'service.py',
            TESTS + 'test_calls_the_route.py',
            why='the core',
            **CORE,
        )
        self.assertIn('test_calls_the_route.py', picked)
        self.assertIn('test_alpha_own.py', picked)
        self.assertIn('test_imports_service.py', picked)

    def test_leaves_the_dependents_of_a_module_out_and_says_so(self):
        got = round_plan(SERVICES + '_stock.py', ALPHA + 'service.py', **CORE)
        self.assertNotIn('test_beta_own.py', names(got.backend))
        self.assertIn('left out: the tests of other modules', printed(got))

    def test_of_a_file_every_test_imports_runs_those_named_after_it(self):
        users = {
            f'{TESTS}test_user_{n}.py': 'from app.models.item import Item\n'
            for n in range(picker.WIDELY_IMPORTED)
        }
        own = {TESTS + 'test_item_rules.py': 'from app.models.item import Item\n'}
        path = 'backend/app/models/item.py'
        picked = self.narrowed(path, why='the core', **CORE, **users, **own)
        self.assertIn('test_item_rules.py', picked)
        self.assertNotIn('test_user_1.py', picked)
        got = round_plan(path, **CORE, **users, **own)
        self.assertIn('101 tests import app/models/item.py', printed(got))
        users.popitem()
        picked = self.narrowed(path, why='the core', **CORE, **users, **own)
        self.assertIn('test_user_1.py', picked)

    def test_of_a_migration_runs_the_schemas_tests_and_its_modules(self):
        path = ALPHA + 'migrations/versions/a.py'
        picked = self.narrowed(path, why='a migration', **CORE)
        self.assertIn('test_upgrades.py', picked)
        self.assertIn('test_alpha_own.py', picked)

    def test_leaves_the_schemas_tests_out_when_it_did_not_change(self):
        walks = TESTS + 'test_walks_the_migrations.py'
        extra = {**CORE, walks: "from alembic import x\nfiles = root.rglob('*')\n"}
        got = round_plan(SERVICES + '_stock.py', **extra)
        self.assertNotIn(walks, got.backend)
        self.assertIn('left out: 1 tests of the migrations', printed(got))
        for path in (walks, 'backend/migrations/versions/a.py'):
            got = round_plan(SERVICES + '_stock.py', path, **extra)
            self.assertIn(walks, got.backend)

    def test_of_a_core_migration_or_model_runs_the_schemas_tests(self):
        for path, why in (
            ('backend/migrations/versions/a.py', 'a migration'),
            ('backend/app/models/item.py', 'the core'),
        ):
            self.assertIn('test_upgrades.py', self.narrowed(path, why=why, **CORE))

    def test_of_a_conftest_runs_the_users_of_its_fixtures(self):
        path = 'backend/tests/unit/conftest.py'
        extra = {
            path: '@pytest.fixture(scope="session")\ndef shelf():\n    pass\n',
            TESTS + 'test_takes_it.py': 'def test_it(shelf):\n    pass\n',
            GAMMA + 'tests/test_elsewhere.py': 'def test_it(shelf):\n    pass\n',
        }
        picked = self.narrowed(path, why='fixtures', **extra)
        self.assertIn('test_takes_it.py', picked)
        self.assertNotIn('test_elsewhere.py', picked)

    def test_of_a_fixture_most_tests_take_says_that_they_are_left_out(self):
        path = 'backend/tests/unit/conftest.py'
        extra = {path: '@pytest.fixture\nasync def shelf():\n    pass\n'}
        for n in range(picker.WIDELY_IMPORTED + 1):
            extra[f'{TESTS}test_user_{n}.py'] = 'def test_it(shelf):\n    pass\n'
        got = round_plan(path, **extra)
        self.assertNotIn('test_user_1.py', names(got.backend))
        self.assertIn('shelf', ' '.join(got.left_out))

    def test_of_a_shared_fixture_file_runs_the_tests_that_name_it(self):
        path = 'backend/tests/fixtures/released/v1.sql'
        listing = {TESTS + 'test_lists.py': "files = listdir('fixtures/released')\n"}
        naming = {TESTS + 'test_names.py': "rows = load('v1.sql')\n"}
        picked = self.narrowed(path, why='a shared fixture', **listing, **naming)
        self.assertTrue({'test_lists.py', 'test_names.py'} <= picked)

    def test_of_the_backends_configuration_runs_a_sample(self):
        for path in (*picker.BACKEND_CONFIG, 'Makefile', 'docker-compose.yml'):
            picked = self.narrowed(path, why=path, **CORE)
            self.assertIn('test_upgrades.py', picked, path)

    def test_of_the_makefile_or_a_deleted_source_narrows_the_frontend(self):
        source = 'frontend/src/lib/format.ts'
        mock_of = {'frontend/src/pages/x.test.ts': "vi.mock('@/lib/format');\n"}
        for path, without in (('Makefile', ()), (source, (source,))):
            got = round_plan(path, without=without, **mock_of)
            self.assertIn('frontend/src/lib/guard.test.ts', got.frontend)
            self.assertIn('frontend: narrowed to', printed(got))
            self.assertNotIn('the whole suite', printed(got))
        self.assertIn('frontend/src/lib/format.test.ts', got.frontend)
        self.assertIn('frontend/src/pages/x.test.ts', got.frontend)

    def test_of_vitests_configuration_runs_all_of_vitest(self):
        got = round_plan('frontend/package.json', 'backend/app/core/engine.py')
        self.assertTrue(got.frontend_full)
        self.assertTrue(got.backend)

    def test_says_that_a_mock_of_the_test_setup_reaches_every_test(self):
        mocks = 'frontend/src/test/mocks/'
        tree = {
            SRC + 'test/setup.ts': (
                'import { server } from "./mocks/server";\n'
                'if (hasDom) {\n  await import("./mocks/browser");\n}\n'
            ),
            mocks + 'browser.ts': '',
            mocks + 'server.ts': 'import { handlers } from "./handlers";\n',
            mocks + 'handlers.ts': 'import { onePage } from "@/test/mocks/page";\n',
            mocks + 'page.ts': '',
            mocks + 'errors.ts': 'import { server } from "./server";\n',
        }
        for name in ('browser', 'server', 'handlers', 'page'):
            path = f'{mocks}{name}.ts'
            got = round_plan(path, **tree)
            self.assertIn('every frontend test runs', printed(got), path)
            self.assertEqual(plan(path, **tree).notes, [], path)
        self.assertEqual(round_plan(mocks + 'errors.ts', **tree).notes, [])

    def test_keeps_a_selection_that_is_narrow_already(self):
        for path in (ALPHA + 'service.py', 'frontend/src/lib/format.ts'):
            self.assertEqual(round_plan(path), plan(path))

    def test_is_what_the_option_asks_for(self):
        with (
            mock.patch.object(picker, 'DiskTree', lambda _root: Memory(FILES)),
            mock.patch('builtins.print') as out,
        ):
            picker.main(['--round', '--files', 'Makefile'])
            self.assertIn('narrowed to', str(out.call_args_list))
            out.reset_mock()
            picker.main(['--files', 'Makefile'])
            self.assertIn('backend: the whole suite', str(out.call_args_list))


class OtherChanges(unittest.TestCase):
    def test_a_changed_test_runs_itself(self):
        got = plan(TESTS + 'test_unrelated.py')
        self.assertEqual(got.backend[TESTS + 'test_unrelated.py'], 'changed test')

    def test_a_deleted_test_runs_nothing_of_it(self):
        path = TESTS + 'test_unrelated.py'
        got = plan(path, without=[path])
        self.assertNotIn(path, got.backend)
        self.assertFalse(got.backend_full)

    def test_a_test_helper_runs_its_users(self):
        got = plan('backend/tests/_helper.py')
        self.assertIn('test_uses_the_helper.py', names(got.backend))
        self.assertFalse(got.backend_full)

    def test_a_test_helper_runs_the_users_of_its_users(self):
        got = plan('backend/tests/_helper.py')
        self.assertIn('test_uses_the_wrapper.py', names(got.backend))

    def test_a_name_written_as_a_string_is_an_import(self):
        got = plan('backend/tests/_helper.py')
        self.assertIn('test_patches_the_helper.py', names(got.backend))

    def test_a_script_runs_the_tests_that_name_it(self):
        got = plan('backend/scripts/check_thing.py')
        self.assertIn('test_runs_the_script.py', names(got.backend))
        self.assertFalse(got.backend_full)

    def test_a_document_runs_its_readers_only(self):
        got = plan('docs/GUIDE.md')
        self.assertEqual(names(got.backend), {'test_reads_the_guide.py'})
        self.assertEqual(got.frontend, {})

    def test_a_change_outside_the_backend_runs_the_readers_of_that_part(self):
        got = plan('frontend/src/lib/format.ts')
        self.assertEqual(names(got.backend), {'test_walks_the_frontend.py'})

    def test_a_common_file_name_needs_its_directory(self):
        # Three manifests: `manifest.json` alone says nothing about which.
        got = plan(BETA + 'manifest.json')
        self.assertNotIn(
            'manifest.test.ts',
            {
                Path(path).name
                for path, why in got.frontend.items()
                if why.startswith('names')
            },
        )


class TheFrontend(unittest.TestCase):
    def test_hands_the_changed_file_to_vitest(self):
        got = plan('frontend/src/lib/format.ts')
        self.assertIn('frontend/src/lib/format.ts', got.frontend)

    def test_adds_the_tests_that_read_files_from_disk(self):
        got = plan('frontend/src/lib/format.ts')
        self.assertIn('frontend/src/lib/guard.test.ts', got.frontend)

    def test_configuration_runs_the_whole_suite(self):
        for path in (
            'frontend/package.json',
            'frontend/package-lock.json',
            'frontend/vite.config.ts',
            'frontend/tsconfig.node.json',
            'frontend/tailwind.config.js',
            'frontend/src/test/setup.ts',
        ):
            got = plan(path)
            self.assertTrue(got.frontend_full, path)
            self.assertEqual(got.frontend, {})

    def test_a_deleted_source_file_runs_the_whole_suite(self):
        path = 'frontend/src/lib/format.ts'
        self.assertTrue(plan(path, without=[path]).frontend_full)

    def test_a_browser_spec_is_not_vitests(self):
        got = plan('frontend/tests/e2e/login.spec.ts')
        self.assertEqual(got.frontend, {})
        self.assertIn('select-e2e-specs', ' '.join(got.notes))


class AChangedTranslation(unittest.TestCase):
    def test_of_a_module_runs_its_tests_and_the_catalog_checks(self):
        got = plan(ALPHA_EN)
        self.assertFalse(got.frontend_full)
        self.assertEqual(
            set(got.frontend),
            CATALOG_CHECKS
            | DISK_READERS
            | {
                SRC + 'modules/alpha/Panel.test.tsx',
                SRC + 'modules/gamma/imports.test.ts',
                SRC + 'modules/gamma/globs.test.ts',
            },
        )

    def test_of_the_core_runs_the_tests_that_name_or_load_it(self):
        got = plan(THINGS_EN)
        self.assertEqual(
            set(got.frontend),
            CATALOG_CHECKS
            | DISK_READERS
            | {
                SRC + 'modules/gamma/root-glob.test.ts',
                SRC + 'modules/gamma/key.test.ts',
                SRC + 'modules/gamma/bound.test.ts',
            },
        )

    def test_of_the_core_says_what_is_left_to_the_full_suite(self):
        other = SRC + 'i18n/locales/pl/things.json'
        got = plan(THINGS_EN, other, **{other: '{}'})
        self.assertEqual(len(got.notes), 1)
        self.assertIn('`things`', got.notes[0])
        self.assertEqual(plan(ALPHA_EN).notes, [])

    def test_with_a_component_still_hands_the_component_to_vitest(self):
        component = SRC + 'modules/alpha/Panel.tsx'
        got = picker.commands(plan(ALPHA_EN, component), 1)[-1]
        self.assertIn('src/modules/alpha/Panel.tsx', got)
        self.assertNotIn('src/modules/alpha/i18n/en.json', got)

    def test_that_was_deleted_runs_the_whole_suite(self):
        for path in (ALPHA_EN, THINGS_EN):
            got = plan(path, without=[path])
            self.assertTrue(got.frontend_full, path)
            self.assertEqual(got.frontend, {})


class TheCommands(unittest.TestCase):
    def test_pytest_gets_the_workers_and_the_files_from_backend(self):
        got = picker.commands(plan(TESTS + 'test_unrelated.py'), 7)[0]
        self.assertEqual(
            got[:11], 'docker compose exec -T backend uv run pytest -q -n 7'.split()
        )
        self.assertIn('tests/unit/test_unrelated.py', got[11:])

    def test_vitest_related_gets_the_files_from_frontend(self):
        only = plan('frontend/src/lib/format.test.ts')
        only.backend = {}
        command = picker.commands(only, 1)[0]
        self.assertEqual(command[4:7], ['frontend', 'npx', 'vitest'])
        self.assertEqual(command[7], 'related')
        self.assertIn('src/lib/format.test.ts', command)
        self.assertIn('--run', command)

    def test_a_whole_suite_has_no_file_list(self):
        got = picker.commands(plan('Makefile'), 3)
        self.assertEqual(got[0][-2:], ['-n', '3'])
        self.assertEqual(got[1][-1], 'run')

    def test_the_worker_count_is_the_scripts_unless_overridden(self):
        root = Path('/repository')
        answer = subprocess.CompletedProcess([], 0, stdout='9\n')
        with mock.patch.object(picker.subprocess, 'run', return_value=answer) as run:
            with mock.patch.dict(picker.os.environ, {'PYTEST_WORKERS': ''}):
                self.assertEqual(picker._workers(root), 9)
            command = run.call_args.args[0]
            self.assertEqual(
                command[1:], [str(root / 'scripts/test-workers.py'), 'pytest']
            )
            with mock.patch.dict(picker.os.environ, {'PYTEST_WORKERS': '5'}):
                self.assertEqual(picker._workers(root), 5)

    def test_a_run_runs_every_suite_and_keeps_the_first_failure(self):
        ran = []

        def fake(command, **_):
            ran.append(command)
            return subprocess.CompletedProcess(command, 3 if len(ran) == 1 else 0)

        with (
            mock.patch.object(picker.subprocess, 'run', fake),
            mock.patch.object(picker, 'DiskTree', lambda _root: Memory(FILES)),
            mock.patch.object(picker, '_workers', lambda _root: 2),
            mock.patch('builtins.print'),
        ):
            status = picker.main(['--files', 'Makefile', '--run'])
        self.assertEqual((status, len(ran)), (3, 2))


class TheChangedFiles(unittest.TestCase):
    def setUp(self):
        # The repository below is the test's own: a caller's `GIT_DIR` would
        # point these commands at another one, and the machine's configuration
        # could sign its commits, run hooks or ignore its files. Git reads the
        # per-user ignore file under `XDG_CONFIG_HOME` with no configuration.
        own = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
        own.update(
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_CONFIG_NOSYSTEM='1',
            XDG_CONFIG_HOME=os.devnull,
        )
        environment = mock.patch.dict(os.environ, own, clear=True)
        environment.start()
        self.addCleanup(environment.stop)

    def test_are_the_branchs_and_the_working_trees(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            def git(*args):
                subprocess.run(
                    ['git', '-c', 'user.name=t', '-c', 'user.email=t@t', *args],
                    cwd=root,
                    check=True,
                    capture_output=True,
                )

            # The base is branched off, not switched away from: a git wrapper
            # may refuse switch and checkout outside its own checkout.
            git('init', '-b', 'work')
            for name in ('kept', 'edited', 'removed'):
                (root / name).write_text(name)
            git('add', '.')
            git('commit', '-m', 'one')
            git('branch', 'base')
            (root / 'committed').write_text('c')
            git('add', 'committed')
            git('commit', '-m', 'two')
            (root / 'edited').write_text('changed')
            (root / 'removed').unlink()
            (root / 'untracked').write_text('u')
            self.assertEqual(
                picker.changed_files(root, 'base'),
                ['committed', 'edited', 'removed', 'untracked'],
            )
            # The working tree's list of files, without what was removed.
            self.assertEqual(
                sorted(picker.DiskTree(root).paths()),
                ['committed', 'edited', 'kept', 'untracked'],
            )


if __name__ == '__main__':
    unittest.main()
