import { expect } from 'chai';

import { getSimpleStringNoArgs, tr } from '../../../../localization/localeTools';
import {
  enSimpleNoArgs,
  enSimpleWithArgs,
  translationsSimpleNoArgs,
} from '../../../../localization/generated/locales';
import { APP_NAME } from '../../../../shared/identity';
import {
  TEXTS_ABOUT_THIS_PROGRAM,
  putOurNameIntoTexts,
  withOurName,
} from '../../../../shared/our_name';

describe('the name of this program in the texts of Session', () => {
  let english: Record<string, string>;

  before(() => {
    putOurNameIntoTexts();
    english = { ...enSimpleNoArgs, ...enSimpleWithArgs };
  });

  it('puts our name where the program is meant', () => {
    expect(withOurName('Session needs to quit. Start Session again.')).to.equal(
      `${APP_NAME} needs to quit. Start ${APP_NAME} again.`
    );
    expect(withOurName('Kilépés a Session-ből')).to.equal(`Kilépés a ${APP_NAME}-ből`);
    expect(withOurName('when setting up Session Desktop.')).to.equal(
      `when setting up ${APP_NAME}.`
    );
  });

  it('finds it in a language without blanks between the words', () => {
    expect(withOurName('するには、Sessionを終了')).to.equal(`するには、${APP_NAME}を終了`);
  });

  it('leaves words alone that only begin or end like it', () => {
    ['Sessions', 'aSession', 'Sessionin', 'session'].forEach(word =>
      expect(withOurName(word)).to.equal(word)
    );
  });

  it('does not put it in twice', () => {
    const once = withOurName('Session needs to quit.');
    expect(withOurName(once)).to.equal(once);
    putOurNameIntoTexts();
    expect(tr('onboardingBackAccountCreation').split(APP_NAME).length).to.equal(2);
  });

  it('has only texts in the list that are there and that say it', () => {
    TEXTS_ABOUT_THIS_PROGRAM.forEach(token => {
      expect(english[token], token).to.be.a('string');
      expect(english[token], token).to.include(APP_NAME);
      expect(english[token].replaceAll(APP_NAME, ''), token).to.not.include('Session');
    });
  });

  it('does it in other languages too', () => {
    expect(getSimpleStringNoArgs('onboardingBackAccountCreation', 'de')).to.include(
      `muss ${APP_NAME} beendet werden`
    );
    const languages = Object.entries(translationsSimpleNoArgs);
    expect(languages.length).to.be.greaterThan(50);
    languages.forEach(([language, texts]) => {
      const text = texts?.onboardingBackAccountCreation;
      expect(text?.replaceAll(APP_NAME, '') ?? '', language).to.not.include('Session');
    });
  });

  it('leaves the service, the network and the help of Session with their name', () => {
    expect(tr('networkName')).to.equal('Session Network');
    expect(tr('tokenNameLong')).to.equal('Session Token');
    expect(tr('helpFAQDescription')).to.include('Session FAQ').and.not.include(APP_NAME);
  });
});
