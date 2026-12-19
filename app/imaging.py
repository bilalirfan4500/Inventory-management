from io import BytesIO

from PIL import Image, ImageStat


def image_signature(content: bytes) -> tuple[list[float], int]:
    """Build a compact color histogram and difference hash without a model dependency."""
    with Image.open(BytesIO(content)) as image:
        image = image.convert("RGB")
        image.thumbnail((256, 256))
        small = image.resize((9, 8))
        gray = small.convert("L")
        pixels = list(gray.getdata())
        difference_hash = 0
        for row in range(8):
            for col in range(8):
                if pixels[row * 9 + col] > pixels[row * 9 + col + 1]:
                    difference_hash |= 1 << (row * 8 + col)

        histogram = image.histogram()
        normalized = []
        for channel in range(3):
            bins = histogram[channel * 256 : (channel + 1) * 256]
            grouped = [sum(bins[index : index + 16]) for index in range(0, 256, 16)]
            total = sum(grouped) or 1
            normalized.extend(value / total for value in grouped)
        return normalized, difference_hash


def similarity(first: tuple[list[float], int], second: tuple[list[float], int]) -> float:
    color_distance = sum(abs(a - b) for a, b in zip(first[0], second[0])) / 2
    hash_distance = (first[1] ^ second[1]).bit_count() / 64
    return max(0.0, min(1.0, 1 - (color_distance * 0.65 + hash_distance * 0.35)))


def image_mean(content: bytes) -> tuple[float, float, float]:
    with Image.open(BytesIO(content)) as image:
        stats = ImageStat.Stat(image.convert("RGB").resize((16, 16)))
        return tuple(stats.mean)
