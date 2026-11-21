import { MEASUREMENT_KEYS } from '../lib/bodyMeasurements.js';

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
          치수 <small>(선택값으로 계산됨 · 직접 수정 가능)</small>
        </legend>
        <table className="measure-table">
          <tbody>
            {MEASUREMENT_KEYS.map((key) => {
              const meta = axesData.measurements[key];
              const isRatio = meta.unit === 'ratio';
              const edited = overrides[key] !== undefined;
              const [lo, hi] = axesData.rules.clamp[key];
              const shown = edited ? Number(overrides[key]) || computed[key] : computed[key];
              return (
                <tr key={key} className={edited ? 'edited' : ''}>
                  <th>{meta.label}</th>
                  <td>
                    <input
                      type="number"
                      step={isRatio ? 0.001 : 0.5}
                      min={lo}
                      max={hi}
                      value={edited ? overrides[key] : computed[key]}
                      onChange={(e) => onOverrideChange(key, e.target.value)}
                    />
                  </td>
                  <td className="unit">{isRatio ? `≈ ${(1 / shown).toFixed(1)}등신` : 'cm'}</td>
                  <td>
                    {edited && (
                      <button type="button" className="link" onClick={() => onOverrideChange(key, undefined)}>
                        계산값 {computed[key]}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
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
