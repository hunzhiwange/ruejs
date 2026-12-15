import { type FC, useState } from '@rue-js/rue'
import { Button, Card, Table } from '@rue-js/design'
import { useI18n } from '@rue-js/i18n'
import ThemePicker from './ThemePicker'

const orders = [
  { key: 'DHB-1028', customer: '山间便利店', amount: '¥1,280.00', status: '待发货' },
  { key: 'DHB-1027', customer: '青禾商行', amount: '¥864.00', status: '已发货' },
  { key: 'DHB-1026', customer: '南街食集', amount: '¥2,416.00', status: '待发货' },
]

const columns = [
  { title: '订单号', dataIndex: 'key' },
  { title: '客户', dataIndex: 'customer' },
  { title: '订单金额', dataIndex: 'amount' },
  { title: '状态', dataIndex: 'status' },
]

const SiteSettings: FC = () => {
  const { _ } = useI18n()
  const [pendingOnly, setPendingOnly] = useState(false)

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-3">
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-primary">Rue Site</p>
        <h1 className="text-4xl font-bold tracking-tight">{_('站点设置')}</h1>
      </header>

      <ThemePicker />

      <Card bordered>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <h2 className="text-xl font-semibold">订单列表示例</h2>
          <Button
            color="primary"
            size="sm"
            aria-pressed={pendingOnly}
            onClick={() => setPendingOnly(!pendingOnly)}
          >
            {pendingOnly ? '显示全部订单' : '只看待发货'}
          </Button>
        </div>
        <div className="overflow-x-auto">
          <Table
            columns={columns}
            dataSource={pendingOnly ? orders.filter(order => order.status === '待发货') : orders}
            rowSelection={{}}
          />
        </div>
      </Card>

      <section className="space-y-4 border-t border-base-300 pt-8">
        <div>
          <h2 className="text-xl font-semibold">{_('语言')}</h2>
          <p className="mt-2 text-sm text-base-content/65">
            {_('当前站点固定为中文；后续语言版本会拆成独立站点。')}
          </p>
        </div>
        <div className="badge badge-outline badge-lg">zh-CN</div>
      </section>
    </div>
  )
}

export default SiteSettings
