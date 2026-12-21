'use client';

import styled, { StyleSheetManager } from 'styled-components';
import { BLUE, GREEN, PURPLE, RED, Scenario } from '../ui';

const ScopeHost = styled.div`
  @scope (&) to (.limit) {
    color: red;

    p {
      color: blue;
    }
  }
`;

const NamespacedScopeHost = styled.div`
  @scope (.card) {
    color: green;

    > span {
      color: purple;
    }
  }
`;

const CustomBox = styled('sc-custom-box')`
  color: green;
  display: block;
`;

const PoppedBox = styled.div.attrs<{ 'data-popped'?: string }>((_props, ast) => ({
  'data-popped': ast.pop('color'),
}))`
  color: red;
`;

export default function Page() {
  return (
    <Scenario
      rows="web-matrix"
      title="Native nested @scope, React 19 custom-element className, and render-time arity-2 attrs"
      expected="scoped host red, scoped paragraph blue, limit paragraph inherits red, namespaced card green with purple span, custom element green, and popped color inherits green"
    >
      <ScopeHost data-testid="scope-host" data-expected={RED}>
        <p data-testid="scope-in" data-expected={BLUE} style={{ margin: 0 }}>
          inside @scope
        </p>
        <div className="limit">
          <p data-testid="scope-out" data-expected={RED} style={{ margin: 0 }}>
            past @scope limit
          </p>
        </div>
      </ScopeHost>

      <div id="ns-scope">
        <StyleSheetManager namespace="#ns-scope">
          <NamespacedScopeHost>
            <div className="card" data-testid="ns-scope-card" data-expected={GREEN}>
              namespaced @scope card{' '}
              <span data-testid="ns-scope-span" data-expected={PURPLE}>
                child span
              </span>
            </div>
          </NamespacedScopeHost>
        </StyleSheetManager>
      </div>

      <CustomBox data-testid="custom-el" data-expected={GREEN}>
        custom element styled via React 19 className
      </CustomBox>

      <div style={{ color: 'green' }}>
        <PoppedBox data-testid="popped-attrs" data-expected={GREEN}>
          arity-2 attrs popped color
        </PoppedBox>
      </div>
    </Scenario>
  );
}
