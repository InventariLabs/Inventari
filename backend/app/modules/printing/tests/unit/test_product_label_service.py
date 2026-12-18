"""A product label carries the product's own code, in bars a scanner reads.

The checks read the bars back off the PNG, so they hold the drawing to the
code rather than to the function that chose it.
"""

import io
from datetime import date

import pytest
from PIL import Image

from app.core.exceptions import ValidationException
from app.modules.printing.services.print_queue_service import (
    _BEST_BEFORE_WORD,
    _details_line,
)
from app.modules.printing.services.product_label_service import (
    ProductLabel,
    barcode_modules,
    generate_product_label_batch_png,
    generate_product_label_png,
    require_fits,
    symbology,
    tape_width_mm,
)
from app.modules.printing.tests.bars import bar_module_px, read_bars


class TestSymbology:
    def test_a_valid_ean13_is_drawn_as_ean13(self) -> None:
        assert symbology('2000000000015') == 'ean13'

    def test_thirteen_digits_with_a_wrong_check_digit_are_code128(self) -> None:
        """Drawn as EAN-13 the library would print a corrected, other code."""
        assert symbology('2000000000010') == 'code128'

    def test_a_sku_is_code128(self) -> None:
        assert symbology('WH-00001') == 'code128'

    def test_a_code_no_barcode_carries_is_refused(self) -> None:
        assert symbology('Żółw-1') is None
        assert barcode_modules('Żółw-1') is None


class TestProductLabelPng:
    def test_the_bars_carry_the_ean13(self) -> None:
        png = generate_product_label_png(
            ProductLabel('Plum butter 300 g', '2000000000015')
        )

        assert read_bars(png) == barcode_modules('2000000000015')

    def test_the_bars_carry_a_sku_as_code128(self) -> None:
        png = generate_product_label_png(ProductLabel('Crate', 'WH-00001'))

        assert read_bars(png) == barcode_modules('WH-00001')

    def test_the_bars_survive_the_lot_line_and_a_long_name(self) -> None:
        png = generate_product_label_png(
            ProductLabel(
                'Plum butter with cinnamon from the autumn harvest, glass jar',
                '2000000000015',
                'Lot L-0042 · Exp. 31.12.2027',
            )
        )

        assert read_bars(png) == barcode_modules('2000000000015')

    def test_a_label_is_drawn_at_its_size(self) -> None:
        png = generate_product_label_png(
            ProductLabel('Crate', '2000000000015'), 50.0, 24.0, dpi=300
        )

        img = Image.open(io.BytesIO(png))
        assert img.size == (591, 283)

    def test_a_batch_lays_the_labels_side_by_side(self) -> None:
        one = Image.open(
            io.BytesIO(generate_product_label_png(ProductLabel('A', 'WH-1')))
        )
        sheet = Image.open(
            io.BytesIO(
                generate_product_label_batch_png(
                    [ProductLabel('A', 'WH-1'), ProductLabel('B', 'WH-2')]
                )
            )
        )

        assert sheet.height == one.height
        assert sheet.width == 2 * one.width + 10


#: Fifty characters of Code 128: 585 modules, 605 with the quiet zones, more
#: than the 555 pixels a 50 mm label has for bars at 300 dpi.
_LONG_CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWX'


class TestABarcodeThatDoesNotFit:
    def test_a_code_wider_than_the_label_is_refused_not_clipped(self) -> None:
        with pytest.raises(ValidationException) as refused:
            generate_product_label_png(ProductLabel('Crate', _LONG_CODE), 50.0, 24.0)

        assert '55 mm' in str(refused.value.detail)

    def test_at_the_width_it_names_the_whole_symbol_prints(self) -> None:
        png = generate_product_label_png(ProductLabel('Crate', _LONG_CODE), 55.0, 24.0)

        assert read_bars(png) == barcode_modules(_LONG_CODE)

    def test_a_coarser_printer_raster_is_refused_too(self) -> None:
        """The agent draws the queued label at its own dots, fewer at 203 dpi."""
        with pytest.raises(ValidationException):
            generate_product_label_png(
                ProductLabel('Crate', _LONG_CODE), 62.0, 24.0, dpi=203
            )


class TestABarcodeThatHasNoRoomToStand:
    """Name and text take their lines first; the bars get what is left."""

    def test_a_label_too_short_for_its_bars_is_refused_not_squashed(self) -> None:
        with pytest.raises(ValidationException) as refused:
            generate_product_label_png(
                ProductLabel('Crate', '2000000000022', 'Lot L-1 · Exp. 2027-12-31'),
                50.0,
                5.0,
            )

        assert '2000000000022' in str(refused.value.detail)

    def test_the_standard_label_keeps_a_long_name_and_details(self) -> None:
        png = generate_product_label_png(
            ProductLabel(
                'Plum butter with cinnamon from the autumn harvest, glass jar',
                '2000000000022',
                'Lot L-0042 · Exp. 31.12.2027',
            ),
            50.0,
            24.0,
        )

        assert read_bars(png) == barcode_modules('2000000000022')

    def test_require_fits_draws_nothing_but_refuses_the_same(self) -> None:
        with pytest.raises(ValidationException):
            require_fits(ProductLabel('Crate', '2000000000022'), 50.0, 5.0)


class TestATightLabelKeepsItsBars:
    """A long name and the lines under it shrink together to leave the bars
    their minimum height on the sizes the label sheet offers."""

    @pytest.mark.parametrize(
        'size_mm', [(50.0, 24.0), (62.0, 29.0), (50.0, 35.0), (50.0, 18.0)]
    )
    def test_a_batch_label_with_an_ordinary_name_prints(
        self, size_mm: tuple[float, float]
    ) -> None:
        label = ProductLabel(
            'Babeczki waniliowe kiermaszowe',
            '20261217-1',
            'Wyprodukowano 17.12.2026\nNajlepiej przed 20.12.2026',
        )

        png = generate_product_label_png(label, *size_mm)

        assert read_bars(png) == barcode_modules(label.code)

    @pytest.mark.parametrize('size_mm', [(50.0, 24.0), (62.0, 29.0), (50.0, 18.0)])
    def test_a_long_name_still_prints_on_the_offered_sizes(
        self, size_mm: tuple[float, float]
    ) -> None:
        label = ProductLabel(
            'Babeczki waniliowe z kruszonką i lukrem domowym',
            '20261217-1',
            'Wyprodukowano 17.12.2026\nNajlepiej przed 20.12.2026',
        )

        png = generate_product_label_png(label, *size_mm)

        assert read_bars(png) == barcode_modules(label.code)

    @pytest.mark.parametrize('size_mm', [(50.0, 24.0), (62.0, 29.0), (50.0, 35.0)])
    def test_a_long_name_with_an_ingredient_list_prints_at_every_offered_size(
        self, size_mm: tuple[float, float]
    ) -> None:
        """
        An ordinary thirty-character name, the batch dates and the ingredient
        list leave room for the bars and the legally sized list on every size.
        """
        label = ProductLabel(
            'Babeczki waniliowe kiermaszowe',
            '20261217-1',
            'Wyprodukowano 17.12.2026\nNajlepiej przed 20.12.2026',
            composition='Ingredients: Plums, SUGAR. May contain: nuts.',
        )

        png = generate_product_label_png(label, *size_mm)

        assert read_bars(png) == barcode_modules(label.code)

    def test_the_tape_width_holds_the_long_name_with_the_ingredient_list(self) -> None:
        label = ProductLabel(
            'Babeczki waniliowe kiermaszowe',
            '20261217-1',
            'Wyprodukowano 17.12.2026\nNajlepiej przed 20.12.2026',
            composition='Ingredients: Plums, SUGAR. May contain: nuts.',
        )

        width = tape_width_mm([label])
        png = generate_product_label_png(label, width, 18.0, dpi=180, max_height_px=128)
        preview = generate_product_label_png(label, width, 18.0)

        assert read_bars(png) == barcode_modules(label.code)
        assert read_bars(preview) == barcode_modules(label.code)


class TestALargerLabelKeepsItsDetailsWhole:
    """The text size follows the label's height; the line must still fit."""

    @pytest.mark.parametrize('size_mm', [(80.0, 60.0), (100.0, 100.0)])
    def test_the_lot_and_expiry_line_is_not_cut_with_an_ellipsis(
        self, monkeypatch: pytest.MonkeyPatch, size_mm: tuple[float, float]
    ) -> None:
        from app.modules.printing.services import product_label_service as svc

        details = 'Lot PLB-20261116-B · Exp. 15 May 2027'
        original = svc._clipped_to_width
        drawn: list[str] = []

        def spy(draw, text, font, max_width):  # type: ignore[no-untyped-def]
            result = original(draw, text, font, max_width)
            drawn.append(result)
            return result

        monkeypatch.setattr(svc, '_clipped_to_width', spy)

        generate_product_label_png(
            ProductLabel('Plum jam', '2000000000022', details), *size_mm
        )

        assert details in drawn

    @pytest.mark.parametrize('size_mm', [(80.0, 60.0), (100.0, 100.0)])
    def test_the_code_line_under_the_bars_is_not_cut_with_an_ellipsis(
        self, monkeypatch: pytest.MonkeyPatch, size_mm: tuple[float, float]
    ) -> None:
        from app.modules.printing.services import product_label_service as svc

        code = 'SKU-2026-11-16-LONG-BATCH-CODE'
        original = svc._clipped_to_width
        drawn: list[str] = []

        def spy(draw, text, font, max_width):  # type: ignore[no-untyped-def]
            result = original(draw, text, font, max_width)
            drawn.append(result)
            return result

        monkeypatch.setattr(svc, '_clipped_to_width', spy)

        png = generate_product_label_png(
            ProductLabel('Crate', code, 'Lot L-1'), *size_mm
        )

        assert code in drawn
        assert read_bars(png) == barcode_modules(code)

    def test_a_line_no_size_holds_is_still_cut_not_drawn_off_the_label(self) -> None:
        png = generate_product_label_png(
            ProductLabel('Crate', '2000000000022', 'Lot ' + 'X' * 200), 80.0, 60.0
        )

        assert Image.open(io.BytesIO(png)).size[0] > 0


class TestTapeWidth:
    """A 24 mm tape is 18 mm high at 180 dpi; the width follows the label."""

    def test_every_bar_module_gets_two_dots_on_the_tape(self) -> None:
        label = ProductLabel('Plum butter 300 g', 'STM-D8655C26')

        width = tape_width_mm([label])
        png = generate_product_label_png(label, width, 18.0, dpi=180, max_height_px=128)
        narrower = generate_product_label_png(
            label, width - 1, 18.0, dpi=180, max_height_px=128
        )

        assert width == 56
        assert bar_module_px(png) >= 2
        assert bar_module_px(narrower) == 1
        assert read_bars(png) == barcode_modules(label.code)

    def test_an_ean13_needs_less_tape_than_a_long_code(self) -> None:
        ean = ProductLabel('Crate', '2000000000015')
        long_code = ProductLabel('Crate', 'STM-D8655C26')

        assert tape_width_mm([ean]) == 35
        assert tape_width_mm([long_code]) == 56

    def test_a_qr_square_counts_in_the_width(self) -> None:
        plain = ProductLabel('A-02-01', 'A-02-01', 'Shelf A')
        with_qr = ProductLabel(
            'A-02-01', 'A-02-01', 'Shelf A', qr='http://localhost:5173/s/A-02-01'
        )

        width = tape_width_mm([with_qr])
        png = generate_product_label_png(
            with_qr, width, 18.0, dpi=180, max_height_px=128
        )
        img = Image.open(io.BytesIO(png))
        beside = Image.new('L', (img.width - img.height, img.height))
        beside.paste(img.crop((img.height, 0, img.width, img.height)), (0, 0))
        out = io.BytesIO()
        beside.save(out, 'PNG')
        bars = out.getvalue()

        assert width > tape_width_mm([plain])
        assert bar_module_px(bars) >= 2
        assert read_bars(bars) == barcode_modules('A-02-01')

    def test_the_widest_label_sets_the_job_width(self) -> None:
        ean = ProductLabel('Crate', '2000000000015')
        long_code = ProductLabel('Crate', 'STM-D8655C26')

        assert tape_width_mm([ean, long_code]) == 56
        assert tape_width_mm([long_code, ean]) == 56

    def test_a_long_name_keeps_a_line_of_its_own_and_stays_readable(self) -> None:
        short = ProductLabel('A', 'A')
        named = ProductLabel('Plum butter 300 g', 'A')

        width = tape_width_mm([named])
        png = generate_product_label_png(named, width, 18.0, dpi=180, max_height_px=128)

        assert width > tape_width_mm([short])
        assert read_bars(png) == barcode_modules('A')

    def test_a_long_name_is_held_on_one_line_at_the_file_raster_too(self) -> None:
        """The preview and queue draw at 300 dpi, where the name's font is wider."""
        from PIL import ImageDraw

        from app.modules.printing.services import product_label_service as svc
        from app.modules.printing.services.label_geometry import raster_for

        label = ProductLabel(
            'Plum butter 300 g with cinnamon from the autumn harvest',
            'STM-D8655C26',
        )

        width = tape_width_mm([label])
        draw = ImageDraw.Draw(Image.new('L', (1, 1)))
        for width_mm, fits in [(width, True), (width - 1, False)]:
            raster = raster_for(width_mm, 18.0)
            inner = raster.width_px - 2 * svc._padding_px(raster)
            one_line = svc._name_width_px(draw, label.name, raster.height_px)
            assert (one_line <= inner) is fits

        require_fits(label, width, 18.0)
        png = generate_product_label_png(label, width, 18.0, dpi=180, max_height_px=128)
        assert bar_module_px(png) >= 2
        assert read_bars(png) == barcode_modules(label.code)

    def test_an_ingredient_list_that_cannot_fit_18_mm_is_refused(self) -> None:
        label = ProductLabel(
            'Plum jam',
            '2000000000015',
            'Made Nov 16, 2025\nBest before May 16, 2026',
            composition='Ingredients: ' + ', '.join(f'item {n}' for n in range(30)),
        )
        width = tape_width_mm([label])

        with pytest.raises(ValidationException) as refused:
            generate_product_label_png(label, width, 18.0, dpi=180, max_height_px=128)

        assert 'ingredient list does not fit' in str(refused.value.detail)
        assert f'{width} × 18 mm' in str(refused.value.detail)


class TestDetailsLine:
    def test_the_lot_and_expiry_read_in_the_reader_language(self) -> None:
        assert (
            _details_line('L-0042', date(2027, 12, 31), 'pl')
            == 'Partia L-0042 · Ważne do 31.12.2027'
        )

    def test_a_food_label_keeps_the_best_before_word(self) -> None:
        assert _BEST_BEFORE_WORD['pl'] == 'Najlepiej spożyć przed'

    def test_a_record_without_either_has_no_line(self) -> None:
        assert _details_line(None, None, 'en') is None
