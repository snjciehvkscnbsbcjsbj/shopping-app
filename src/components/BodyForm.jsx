import { MEASUREMENT_KEYS, LOWER_BODY_KEYS } from '../lib/bodyMeasurements.js';

const UPPER_KEYS = MEASUREMENT_KEYS.filter((k) => !LOWER_BODY_KEYS.includes(k));

/** 이 값이 체형 선택으로 추정한 값인지, 사용자가 직접 넣은 값인지 */
function SourceTag({ edited }) {
  return <span className={`source-tag ${edited ? 'manual' : 'estimated'}`}>{edited ? '직접 입력' : '추정'}</span>;
}

function MeasureRow({ k: key, axesData, computed, overrides, onOverrideChange }) {
  const meta = axesData.measurements[key];
  const isRatio = meta.unit === 'ratio';
  const edited = overrides[key] !== undefined;
  const [lo, hi] = axesData.rules.clamp[key];
  const shown = edited ? Number(overrides[key]) || computed[key] : computed[key];
  return (
    <tr className={edited ? 'edited' : ''}>
      <th title={meta.note ?? ''}>{meta.label}</th>
      <td>
        <input
          type="number"
          step={isRatio ? 0.001 : meta.unit === 'mm' ? 5 : 0.5}
          min={lo}
          max={hi}
          value={edited ? overrides[key] : computed[key]}
          onChange={(e) => onOverrideChange(key, e.target.value)}
        />
      </td>
      <td className="unit">{isRatio ? `≈ ${(1 / shown).toFixed(1)}등신` : meta.unit}</td>
      <td>
        <SourceTag edited={edited} />
        {edited && (
          <button type="button" className="link" onClick={() => onOverrideChange(key, undefined)}>
            추정값 {computed[key]}
          </button>
        )}
      </td>
    </tr>
  );
}

/**
 * 체형 선택: 성별, 키, 6개 축 3단계 + 계산된 치수(직접 수정 가능).
 * overrides[key]는 사용자가 입력한 문자열. 비어 있으면 계산값을 씀.
 */
export default function BodyForm({ axesData, input, onInputChange, computed, overrides, onOverrideChange, onResetOverrides }) {
  const set = (patch) => onInputChange({ ...input, ...patch });
  const { min, max, step } = axesData.height;

  return (
    <div className="body-form">
      <fieldset>
        <legend>성별</legend>
        <div className="segmented">
          {Object.entries(axesData.genders).map(([id, g]) => (
            <label key={id} className={input.gender === id ? 'on' : ''}>
              <input type="radio" name="gender" value={id} checked={input.gender === id} onChange={() => set({ gender: id })} />
              {g.label}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend>키 (cm)</legend>
        <div className="height-row">
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={input.height}
            onChange={(e) => set({ height: Number(e.target.value) })}
          />
          <input
            type="number"
            min={min}
            max={max}
            step={step}
            value={input.height}
            onChange={(e) => set({ height: e.target.value === '' ? '' : Number(e.target.value) })}
          />
        </div>
      </fieldset>

      {axesData.axes.map((axis) => (
        <fieldset key={axis.id}>
          <legend>{axis.label}</legend>
          <div className="segmented">
            {axis.levels.map((level) => (
              <label key={level.id} className={input[axis.id] === level.id ? 'on' : ''}>
                <input
                  type="radio"
                  name={axis.id}
                  value={level.id}
                  checked={input[axis.id] === level.id}
                  onChange={() => set({ [axis.id]: level.id })}
                />
                {level.label}
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      <fieldset>
        <legend>
          치수 <small>(선택값으로 추정 · 직접 입력하면 그 값을 우선)</small>
        </legend>
        <table className="measure-table">
          <tbody>
            {UPPER_KEYS.map((key) => (
              <MeasureRow key={key} k={key} axesData={axesData} computed={computed} overrides={overrides} onOverrideChange={onOverrideChange} />
            ))}
          </tbody>
        </table>
      </fieldset>

      <fieldset>
        <legend>
          하체·발 <small>(하의·신발 핏 예측에 씀)</small>
        </legend>
        <table className="measure-table">
          <tbody>
            {LOWER_BODY_KEYS.map((key) => (
              <MeasureRow key={key} k={key} axesData={axesData} computed={computed} overrides={overrides} onOverrideChange={onOverrideChange} />
            ))}
            {axesData.footWidth && (
              <tr className={overrides.footWidth !== undefined ? 'edited' : ''}>
                <th>{axesData.footWidth.label}</th>
                <td>
                  <select value={overrides.footWidth ?? computed.footWidth} onChange={(e) => onOverrideChange('footWidth', e.target.value)}>
                    {axesData.footWidth.levels.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="unit" />
                <td>
                  <SourceTag edited={overrides.footWidth !== undefined} />
                  {overrides.footWidth !== undefined && (
                    <button type="button" className="link" onClick={() => onOverrideChange('footWidth', undefined)}>
                      추정값 {axesData.footWidth.levels.find((l) => l.id === computed.footWidth)?.label}
                    </button>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {Object.keys(overrides).length > 0 && (
          <button type="button" onClick={onResetOverrides}>
            수정한 치수 모두 되돌리기
          </button>
        )}
      </fieldset>
    </div>
  );
}
