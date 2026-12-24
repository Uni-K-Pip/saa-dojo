// シナリオの操作の全順列と、「自由に試す」の全スイッチを確かめます。
const presetChoices = {
  port: [443, 80, 22, 3306], igw: [false, true], appRoute: ['none', 'nat', 'igw'], s3Endpoint: [false, true],
  appPublicIp: [false, true], natSubnet: ['pub', 'data'], appNacl: ['default', 'https', 'ephemeral'], appInbound: ['alb', 'any', 'none'],
};
const presetTargets = {
  alb: ['app', 'db', 'nat', 'client', 'update', 's3'],
  app: ['alb', 'db', 'nat', 'client', 'update', 's3'],
  db: ['alb', 'app', 'nat', 'client', 'update', 's3'],
  client: ['alb', 'app', 'db', 'nat'],
  update: ['alb', 'app', 'db', 'nat'],
};

export function checkTraceReading({ engine, scenarios }) {
  if (engine.READING?.length !== 7) throw new Error('読み方が 7 段落ではありません。確認の番号と段落の対応を見直してください');
  let runs = 0;
  let rejected = 0;
  const counts = {
    internet: 0, internetRoute: 0, stopped: 0, externalReturn: 0, routePass: 0, routeStop: 0,
    markIgw: 0, markNat: 0, public: 0, private: 0, isolated: 0,
  };
  const mismatches = [];

  function check(config, label) {
    const result = engine.run(config);
    if (!result.ok) {
      rejected++;
      return;
    }
    runs++;
    const expect = (line, condition, message) => {
      if (!condition && mismatches.length < 20) mismatches.push({ line, label, message });
    };
    const { forward: forwardStages, return: returnStages, subnetKinds: kinds } = result.output ?? {};
    const forward = Array.isArray(forwardStages) ? forwardStages : [];
    const back = Array.isArray(returnStages) ? returnStages : [];
    const subnetKinds = Array.isArray(kinds) ? kinds : [];
    const isHost = (id) => config.hosts.some((host) => host.id === id);
    const all = [...forward, ...back];

    expect(2, forward === forwardStages && back === returnStages, '行きか戻りの段の配列がありません');
    const stopAt = all.findIndex(({ verdict }) => verdict === 'stop');
    if (stopAt >= 0) {
      counts.stopped++;
      expect(2, stopAt === all.length - 1, '止まった段のあとに段があります');
    }
    expect(2, !forward.some(({ verdict }) => verdict === 'stop') || back.length === 0, '行きで止まった通信に戻りがあります');

    if (!isHost(config.flow.from)) {
      counts.internet++;
      expect(3, forward[0]?.gate === 'igw', 'インターネットから始まる行きの最初にインターネットゲートウェイの段がありません');
      const routes = forward.filter(({ gate }) => gate === 'route').length;
      counts.internetRoute += routes;
      expect(3, routes === 0, 'インターネットから始まる行きにルートテーブルの段があります');
    }

    if (!isHost(config.flow.to)) {
      if (forward.at(-1)?.gate === 'arrive') expect(4, back.length > 0, 'VPC の外の相手に届いた通信に戻りがありません');
      if (back.length) {
        counts.externalReturn++;
        expect(4, ['igw', 'vpce'].includes(back[0].gate), 'VPC の外の相手からの戻りがゲートウェイの段から始まりません');
        expect(4, forward.some(({ gate, at }) => gate === back[0].gate && at === back[0].at), '戻りの最初のゲートウェイの段が行きにありません');
      }
    }

    for (const { gate, at, verdict, route } of all) {
      if (gate !== 'route') continue;
      if (verdict === 'pass') {
        counts.routePass++;
        expect(5, route?.dest && route?.target, `${at} のルートテーブルを通った段に宛先とターゲットが揃ったルートがありません`);
      } else {
        counts.routeStop++;
        expect(5, route === undefined, `${at} のルートテーブルで止まった段にルートが出ています`);
      }
    }

    const nat = config.hosts.find(({ kind }) => kind === 'nat-gateway');
    const natSubnet = nat && config.subnets.find(({ id }) => id === nat.subnet);
    const natHasIgwRoute = natSubnet && config.routeTables[natSubnet.routeTable].some(({ target }) => target === 'igw');
    for (const [phase, stages] of [['forward', forward], ['return', back]]) {
      for (const { gate, at, translate, model } of stages) {
        const toNat = nat && gate === 'igw' && translate?.to === nat.ip && translate?.from === config.publicIps?.[nat.id];
        if (model) expect(6, translate, `${at} のアドレスの付け替えがない段に「表し方」の印があります`);
        if (toNat) {
          counts.markIgw++;
          expect(6, model === true, `${at} の NAT ゲートウェイ宛ての付け替えに「表し方」の印がありません`);
        }
        if (phase === 'forward' && gate === 'nat' && translate && !natHasIgwRoute) {
          counts.markNat++;
          expect(6, model === true, `${at} の、インターネットゲートウェイへのルートがないサブネットでの付け替えに「表し方」の印がありません`);
        } else if (!toNat) expect(6, !model, `${at} の、事実で裏づけた付け替えに「表し方」の印があります`);
      }
    }

    expect(7, subnetKinds.length === config.subnets.length, '札の数がサブネットの数と違います');
    for (const subnet of config.subnets) {
      const found = subnetKinds.filter(({ subnet: id }) => id === subnet.id);
      expect(7, found.length === 1, `${subnet.id} の札が ${found.length} 個あります`);
      const outside = config.routeTables[subnet.routeTable].filter(({ target }) => target !== 'local');
      const expected = outside.some(({ target }) => target === 'igw') ? 'public' : outside.length ? 'private' : 'isolated';
      if (found.length === 1) expect(7, found[0].kind === expected, `${subnet.id} の札は ${expected} ですが、${found[0].kind} です`);
      expect(7, outside.every(({ dest }) => dest !== 'local'), `${subnet.id} で VPC の外へのルートの宛先が local です`);
      counts[expected]++;
    }
  }

  for (const { id, config, toggles } of scenarios) {
    const walk = (current, remaining, pressed) => {
      check(current, `${id} ${pressed.join('+') || 'initial'}`);
      for (const [index, toggle] of remaining.entries()) {
        walk({ ...current, ...toggle.set }, remaining.filter((_, i) => i !== index), [...pressed, toggle.id]);
      }
    };
    walk(config, toggles, []);
  }

  const combinations = Object.entries(presetChoices).reduce(
    (list, [key, values]) => list.flatMap((choice) => values.map((value) => ({ ...choice, [key]: value }))), [{}],
  );
  for (const switches of combinations) {
    for (const [from, targets] of Object.entries(presetTargets)) {
      for (const to of targets) {
        const values = { ...switches, from, to };
        check(engine.buildPresetConfig(values), `プリセット ${JSON.stringify(values)}`);
      }
    }
  }
  return { states: runs + rejected, runs, rejected, counts, mismatches };
}
