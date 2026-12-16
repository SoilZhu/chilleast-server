import { describe, expect, it } from 'vitest';
import { parseCmaWeather } from '../src/domains/weather/cma';
import { parseWeatherCom } from '../src/domains/weather/weather_com';
import {
  alternateWeatherLocations,
  defaultWeatherLocation,
  resolveWeatherLocation,
} from '../src/domains/weather/locations';

describe('weather locations', () => {
  it('resolves district adcodes and city-only names', () => {
    const district = resolveWeatherLocation({ adcode: '430102' });
    expect(district?.city).toBe('长沙市');
    expect(district?.district).toBe('芙蓉区');
    expect(district?.weatherCode).toBe('101250107');

    const cityOnly = resolveWeatherLocation({ city: '长沙' });
    expect(cityOnly?.province).toBe('湖南省');
    expect(cityOnly?.district).not.toBe('市辖区');
    expect(defaultWeatherLocation.city).toBe('长沙市');
  });

  it('builds alternate stations in the same city', () => {
    const location = resolveWeatherLocation({ adcode: '430101' })!;
    const alternates = alternateWeatherLocations(location);
    expect(alternates.length).toBeGreaterThan(0);
    expect(alternates.every((item) => item.city === '长沙市')).toBe(true);
  });
});

function chinaDate(offsetDays: number): string {
  const date = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(date)
    .replaceAll('-', '/');
}

describe('CMA weather parser', () => {
  const today = chinaDate(0);
  const tomorrow = chinaDate(1);
  const raw = {
    location: {
      id: 'P5599',
      name: '湘江新区',
      path: '中国, 湖南, 长沙',
    },
    daily: [
      {
        date: today,
        high: 1,
        low: -1,
        dayText: '冻雨',
        dayCode: 19,
        dayWindDirection: '北风',
        dayWindScale: '3~4级',
        nightText: '小雨',
        nightCode: 7,
        nightWindDirection: '北风',
        nightWindScale: '微风',
      },
      {
        date: tomorrow,
        high: 2,
        low: -2,
        dayText: '多云',
        dayCode: 1,
        dayWindDirection: '北风',
        dayWindScale: '微风',
        nightText: '多云',
        nightCode: 1,
        nightWindDirection: '北风',
        nightWindScale: '微风',
      },
    ],
    now: {
      precipitation: 0,
      temperature: 1.1,
      pressure: 1015,
      humidity: 92,
      windDirection: '北风',
      windDirectionDegree: 350,
      windSpeed: 3.1,
      windScale: '3级',
      feelst: -2.3,
    },
    alarm: [
      {
        id: 'alarm-1',
        title: '湖南省发布低温雨雪冰冻黄色预警',
        type: 'p0015003',
        level: '黄色',
        description: '注意防寒',
        effective: '2026/12/16 15:07',
      },
    ],
    lastUpdate: '2026/12/16 17:55',
  };

  it('normalizes current weather, daily forecast, and alarms', () => {
    // Keep the parser's freshness check independent from the current date.
    const snapshot = parseCmaWeather(raw, defaultWeatherLocation, 2);
    expect(snapshot.location.stationId).toBe('P5599');
    expect(snapshot.current.temperature).toBe(1.1);
    expect(snapshot.current.condition).toBe('冻雨');
    expect(snapshot.current.feelsLike).toBe(-2.3);
    expect(snapshot.current.humidity).toBe(92);
    expect(snapshot.daily).toHaveLength(2);
    expect(snapshot.daily[0]?.high).toBe(1);
    expect(snapshot.daily[1]?.dayText).toBe('多云');
    expect(snapshot.alarms[0]?.title).toContain('预警');
    expect(snapshot.source).toBe('weather.cma.cn');
  });

  it('hides stale daily data from a lagging station', () => {
    const stale = {
      ...raw,
      daily: [
        {
          ...raw.daily[0],
          date: '2020/10/22',
        },
      ],
    };
    const snapshot = parseCmaWeather(stale, defaultWeatherLocation, 1);
    expect(snapshot.forecastAvailable).toBe(false);
    expect(snapshot.daily).toEqual([]);
  });

  it('parses district-precision China Weather Network script data', () => {
    const monthDay = chinaDate(0).slice(5);
    const text = `
      var cityDZ = {"weatherinfo":{"city":"长沙","cityname":"changsha","weather":"多云"}};
      var alarmDZ = {"w":[{"w10":"a1","w13":"道路结冰黄色预警","w5":"道路结冰","w7":"黄色","w9":"注意防滑","w8":"2026-12-16 06:42"}]};
      var dataSK = {"city":"101250107","temp":"1.1","WD":"北风","WS":"3级","SD":"90%","qy":"1025","rain":"0","time":"17:35","date":"2026-12-16","weather":"多云","weathercode":"d01"};
      var fc = {"f":[{"fa":"01","fb":"07","fc":"1","fd":"-2","fe":"北风","ff":"北风","fg":"<3级","fh":"<3级","fi":"${monthDay}"}]};
    `;
    const snapshot = parseWeatherCom(text, defaultWeatherLocation, 2);
    expect(snapshot.source).toBe('weather.com.cn');
    expect(snapshot.location.precision).toBe('district');
    expect(snapshot.current.temperature).toBe(1.1);
    expect(snapshot.current.condition).toBe('多云');
    expect(snapshot.daily).toHaveLength(1);
    expect(snapshot.daily[0]?.nightText).toBe('小雨');
    expect(snapshot.alarms[0]?.title).toContain('预警');
  });
});
