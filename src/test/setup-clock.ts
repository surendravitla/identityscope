/**
 * The tests run against a made-up tenant whose data is dated around 20 November 2026. So that they
 * give the same result on any day, the clock of the test process starts at a fixed moment (and
 * then runs normally). Loaded before every test file by `npm test`.
 */
const RealDate = Date;
const START = RealDate.parse(process.env['IDENTITYSCOPE_TEST_CLOCK'] || '2026-11-28T12:00:00Z');
const realStart = RealDate.now();
const now = () => START + (RealDate.now() - realStart);

class TestDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(now());
    else super(...(args as [number]));
  }
  static override now(): number {
    return now();
  }
}
(globalThis as { Date: DateConstructor }).Date = TestDate as unknown as DateConstructor;
