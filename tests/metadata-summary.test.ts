import { expect, test } from 'vitest';
import { imageSummary } from '../src/main/services/metadata';

test('图片摘要包含 ISO、完整尺寸和常用拍摄参数', () => {
  const summary = imageSummary([
    { key: 'Exif.Photo.ISOSpeedRatings', value: '1600' },
    { key: 'Exif.Photo.PixelXDimension', value: '6000' },
    { key: 'Exif.Photo.PixelYDimension', value: '4000' },
    { key: 'Exif.Photo.FocalLengthIn35mmFilm', value: '50.0 mm' },
    { key: 'Exif.Photo.ExposureBiasValue', value: '-1/3 EV' },
    { key: 'Exif.Photo.WhiteBalance', value: 'Auto' },
  ], []);
  expect(summary).toEqual(expect.arrayContaining([
    { group: '拍摄', label: 'ISO', value: '1600' },
    { group: '拍摄', label: '尺寸', value: '6000 × 4000' },
    { group: '拍摄', label: '等效焦距', value: '50.0 mm' },
    { group: '拍摄', label: '曝光补偿', value: '-1/3 EV' },
    { group: '拍摄', label: '白平衡', value: 'Auto' },
  ]));
  expect(imageSummary([], [])).toEqual([]);
});
