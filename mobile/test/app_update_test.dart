import 'package:flutter_test/flutter_test.dart';
import 'package:fleetops_mobile/core/app_update.dart';

void main() {
  test('split-per-ABI version codes come down to the release number', () {
    expect(releaseNumber('2004'), 4);
    expect(releaseNumber('1004'), 4);
    expect(releaseNumber('4'), 4);
    expect(releaseNumber('junk'), 0);
  });

  test('offers only a newer build that can be downloaded', () {
    const url = '/api/public/app/android/apk';
    expect(offersNewer({'available': true, 'build': 5, 'downloadUrl': url}, 4), isTrue);
    expect(offersNewer({'available': true, 'build': 4, 'downloadUrl': url}, 4), isFalse);
    expect(offersNewer({'available': true, 'build': 3, 'downloadUrl': url}, 4), isFalse);
    expect(offersNewer({'available': false, 'build': 9, 'downloadUrl': url}, 4), isFalse);
    expect(offersNewer({'available': true, 'build': null, 'downloadUrl': url}, 4), isFalse);
    expect(offersNewer({'available': true, 'build': 9}, 4), isFalse);
    expect(offersNewer(null, 4), isFalse);
  });

  test('the download path resolves against the API host', () {
    expect(
      resolveDownloadUrl('https://fleet.example.com/api', '/api/public/app/android/apk'),
      'https://fleet.example.com/api/public/app/android/apk',
    );
    expect(resolveDownloadUrl('https://fleet.example.com/api', 'https://cdn.example.com/a.apk'), 'https://cdn.example.com/a.apk');
  });

  test('every banner phrase has Swahili', () {
    expect(appUpdateSw.values.every((v) => v.isNotEmpty), isTrue);
    expect(appUpdateSw.length, 10);
  });
}
