package truenas

import (
	"context"
	"encoding/json"
	"testing"
)

// Independent maxima would combine eth0's receive rate with br0's send rate.
func TestRealtimeAutoNetworkUsesOneInterface(t *testing.T) {
	for _, rows := range []string{
		`{"name":"interface","identifier":"eth0","legend":["received","sent"],"data":[[8000,1000]]},{"name":"interface","identifier":"br0","legend":["received","sent"],"data":[[4000,6000]]}`,
		`{"name":"interface","identifier":"br0","legend":["received","sent"],"data":[[4000,6000]]},{"name":"interface","identifier":"eth0","legend":["received","sent"],"data":[[8000,1000]]}`,
	} {
		caller := networkCaller(rows)
		got, err := NewCollectors(caller, nil).CollectRealtime(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		if got.NetworkRxBps != 500000 || got.NetworkTxBps != 750000 {
			t.Fatalf("auto rates = %v/%v, want br0 pair 500000/750000", got.NetworkRxBps, got.NetworkTxBps)
		}
	}
}

func TestRealtimeAutoNetworkTieUsesIdentifier(t *testing.T) {
	caller := networkCaller(`{"name":"interface","identifier":"eth0","legend":["received","sent"],"data":[[8000,2000]]},{"name":"interface","identifier":"br0","legend":["received","sent"],"data":[[4000,6000]]}`)
	got, err := NewCollectors(caller, nil).CollectRealtime(context.Background())
	if err != nil || got.NetworkRxBps != 500000 || got.NetworkTxBps != 750000 {
		t.Fatalf("tie = %#v, %v; want lexicographic br0 pair", got, err)
	}
}

func TestRealtimeDoesNotCombineIncompleteNetworkSamples(t *testing.T) {
	for _, rows := range []string{
		`{"name":"interface","identifier":"eth0","legend":["received","sent"],"data":[[8000,null]]},{"name":"interface","identifier":"br0","legend":["received","sent"],"data":[[null,6000]]}`,
		`{"name":"interface","identifier":"eth0","legend":["received","sent"],"data":[[8000,null],[null,6000]]}`,
	} {
		got, err := NewCollectors(networkCaller(rows), nil).CollectRealtime(context.Background())
		if err == nil {
			t.Fatalf("incomplete samples reported as successful: %#v", got)
		}
	}
}

func networkCaller(rows string) *fixtureCaller {
	return networkWithCPU(`{"name":"cpu","legend":["cpu"],"data":[[42]]}`, rows)
}

func networkWithCPU(cpu, rows string) *fixtureCaller {
	return &fixtureCaller{responses: map[string][]json.RawMessage{
		"reporting.netdata_graphs":   {json.RawMessage(`[{"name":"interface","identifiers":["eth0","br0"]}]`)},
		"system.info":                {json.RawMessage(`{"physmem":100}`)},
		"reporting.netdata_get_data": {json.RawMessage(`[` + cpu + `,{"name":"memory","legend":["available"],"data":[[20]]},` + rows + `]`)},
	}}
}

func TestRealtimeUsesSecondsAndCompletePairsPerInterface(t *testing.T) {
	caller := networkWithCPU(
		`{"name":"cpu","legend":["time","cpu","cpu0"],"data":[[90,100,89],[91,0,87],[93,null,99],[99,50,99],[100,10,80]]}`,
		`{"name":"interface","identifier":"eth0","legend":["time","sent","received"],
		"data":[[95,8000,6000],[96,0,8],[97,null,123],[98,250,null],[99,8,0],[100,-1,999]]},
		{"name":"interface","identifier":"br0","legend":["time","received","sent"],"data":[[95,80,80],[100,null,null]]}`)
	got, err := NewCollectors(caller, nil).CollectRealtime(context.Background())
	if err != nil || got.CPUPercent != 20 || got.NetworkInterface != "eth0" || got.NetworkRxBps != 500 || got.NetworkTxBps != 500 {
		t.Fatalf("unexpected window: %#v, %v", got, err)
	}
	if len(got.NetworkInterfaces) != 2 || got.NetworkInterfaces[0].Available || got.NetworkInterfaces[1].RxBps != 500 {
		t.Fatalf("per-interface samples = %#v", got.NetworkInterfaces)
	}
}
